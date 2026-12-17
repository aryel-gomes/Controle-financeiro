import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY_MISSING");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

interface ExistingBillHint {
  id: string;
  description: string;
  amount: number;
  date: string;
  category: string;
  cardName?: string;
  isPaid: boolean;
}

interface AnalyzeRequestBody {
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  documentHint?: string;
  referenceYear?: number;
  referenceMonth?: number;
  existingCards?: string[];
  existingBills?: ExistingBillHint[];
}

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    documentType: {
      type: "string",
      description:
        "Tipo identificado do documento: 'fatura_cartao', 'extrato_bancario', 'boleto_conta', 'comprovante_pagamento', 'cupom_fiscal', ou 'outro'.",
    },
    institutionOrStore: {
      type: "string",
      description:
        "Nome do banco, cartão (ex: Nubank, Itaú, Inter, Santander, C6) ou estabelecimento comercial identificado.",
    },
    detectedCardName: {
      type: "string",
      description:
        "Nome do cartão de crédito caso seja uma fatura ou comprovante de cartão (vazio se não aplicável).",
    },
    referenceMonth: {
      type: "string",
      description: "Mês de referência principal no formato YYYY-MM se identificado.",
    },
    summaryNote: {
      type: "string",
      description: "Resumo curto em português do que foi encontrado no documento.",
    },
    items: {
      type: "array",
      description: "Lista de lançamentos, compras, contas ou comprovantes extraídos do documento.",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["income", "expense"],
            description: "income para entradas/recebimentos/salários; expense para gastos/compras/contas.",
          },
          category: {
            type: "string",
            enum: [
              "credit_card",
              "fixed_debt",
              "general_expenses",
              "salary",
              "commission",
              "freelance",
              "investments",
              "other_income",
            ],
            description:
              "credit_card para compras/fatura de cartão; fixed_debt para contas fixas/boletos (luz, água, internet, aluguel, condomínio, telefone, escola); general_expenses para compras avulsas, supermercado, farmácia, restaurante, transporte, PIX enviado; salary/commission/freelance/investments/other_income para entradas.",
          },
          description: {
            type: "string",
            description: "Descrição limpa e clara em português (sem códigos internos confusos).",
          },
          amount: {
            type: "number",
            description: "Valor positivo em Reais (BRL), ex: 149.90.",
          },
          date: {
            type: "string",
            description: "Data da compra, vencimento ou pagamento no formato YYYY-MM-DD.",
          },
          paymentMethod: {
            type: "string",
            enum: ["credit_card", "debit_card", "pix", "boleto", "cash", "bank_transfer"],
            description: "Forma de pagamento identificada.",
          },
          cardName: {
            type: "string",
            description: "Nome do cartão caso seja credit_card, caso contrário string vazia.",
          },
          currentInstallment: {
            type: "integer",
            description: "Número da parcela atual (ex: 3 se for 03/10), ou 1 se à vista.",
          },
          totalInstallments: {
            type: "integer",
            description: "Total de parcelas (ex: 10 se for 03/10), ou 1 se à vista.",
          },
          isPaid: {
            type: "boolean",
            description:
              "true se for comprovante já pago/recebido, cupom fiscal pago no ato, PIX efetuado ou débito em conta; false se for boleto a vencer ou fatura de cartão aberta a pagar.",
          },
          matchedExistingId: {
            type: "string",
            description:
              "ID de uma conta existente fornecida na lista existingBills que corresponde a este item (ex: mesma conta fixa de luz/aluguel ou mesma fatura), ou string vazia se for um lançamento novo.",
          },
          matchReason: {
            type: "string",
            description: "Explicação breve em português do motivo da correspondência com a conta existente, ou string vazia.",
          },
          notes: {
            type: "string",
            description: "Observações extras úteis (ex: código de barras parcial, estabelecimento, horário, CNPJ).",
          },
        },
        required: [
          "type",
          "category",
          "description",
          "amount",
          "date",
          "paymentMethod",
          "isPaid",
        ],
      },
    },
  },
  required: ["documentType", "institutionOrStore", "summaryNote", "items"],
};

async function createServer() {
  const app = express();

  app.use(express.json({ limit: "25mb" }));

  // Ensure body-parser errors (e.g., 413 Payload Too Large) return clean JSON instead of HTML
  app.use((err: any, _req: Request, res: Response, next: (err?: any) => void) => {
    if (err && (err.type === "entity.too.large" || err.status === 413)) {
      res.status(413).json({
        error: "O arquivo enviado é muito grande (limite de 25 MB). Tente um PDF menor ou uma foto mais leve.",
      });
      return;
    }
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({ error: "Formato de requisição inválido." });
      return;
    }
    next(err);
  });

  // Healthcheck
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Analyze PDF or Receipt Photo using Gemini Multimodal Interactions API
  app.post("/api/documents/analyze", async (req: Request, res: Response) => {
    try {
      const body = req.body as AnalyzeRequestBody;
      const {
        fileBase64,
        mimeType,
        fileName,
        documentHint,
        referenceYear,
        referenceMonth,
        existingCards = [],
        existingBills = [],
      } = body;

      if (!fileBase64 || typeof fileBase64 !== "string") {
        res.status(400).json({ error: "Arquivo não enviado." });
        return;
      }

      if (!mimeType || (mimeType !== "application/pdf" && !mimeType.startsWith("image/"))) {
        res.status(400).json({
          error: "Formato não suportado. Envie um arquivo PDF ou uma foto/imagem (JPG, PNG, WEBP).",
        });
        return;
      }

      // Strip data URL prefix if present
      const cleanBase64 = fileBase64.includes(",") ? fileBase64.split(",")[1] : fileBase64;
      if (!cleanBase64 || cleanBase64.length < 32) {
        res.status(400).json({ error: "Conteúdo do arquivo inválido ou vazio." });
        return;
      }

      const ai = getGeminiClient();
      const todayIso = new Date().toISOString().slice(0, 10);
      const refMonthStr =
        referenceYear && referenceMonth !== undefined
          ? `${referenceYear}-${String(referenceMonth + 1).padStart(2, "0")}`
          : todayIso.slice(0, 7);

      const compactBills = existingBills.slice(0, 80).map((b) => ({
        id: b.id,
        desc: b.description,
        val: b.amount,
        date: b.date,
        cat: b.category,
        card: b.cardName || "",
        paid: b.isPaid,
      }));

      const promptText = [
        `Analise este documento financeiro (${fileName || "arquivo anexado"}).`,
        `Data de hoje: ${todayIso}. Mês atualmente aberto no app: ${refMonthStr}.`,
        documentHint && documentHint !== "auto"
          ? `Dica informada pelo usuário sobre o documento: ${documentHint}.`
          : "",
        existingCards.length > 0
          ? `Cartões cadastrados pelo usuário no app: ${existingCards.join(", ")}. Se o documento for de um desses cartões, use exatamente o mesmo nome em cardName/detectedCardName.`
          : "",
        compactBills.length > 0
          ? `Contas e lançamentos já existentes no app (para você identificar se o PDF/comprovante está pagando ou atualizando alguma conta já lançada): ${JSON.stringify(compactBills)}`
          : "",
        `Regras importantes de extração:`,
        `1. Extraia TODAS as transações/compras/contas relevantes. Se for um comprovante único (PIX, boleto pago, cupom fiscal, nota fiscal), extraia 1 item consolidado com o valor total pago (não duplique os subitens de um mesmo cupom fiscal, a menos que faça sentido; prefira o valor total da compra no estabelecimento).`,
        `2. Se for uma FATURA DE CARTÃO DE CRÉDITO ou EXTRATO BANCÁRIO com vários lançamentos, extraia cada compra/movimentação individualmente como um item na lista (ignorando linhas informativas como "Saldo anterior", "Pagamento de fatura recebido" ou subtotais que duplicariam as compras).`,
        `3. Se for um BOLETO ou CONTA FIXA (luz, água, internet, aluguel, condomínio, telefone), defina category="fixed_debt", paymentMethod="boleto", e isPaid=false (ou true se houver indicação clara de "Comprovante de Pagamento" / "Pago").`,
        `4. Em compras parceladas de cartão (ex: "MERCADO 02/06" ou "2 de 6"), preencha currentInstallment=2 e totalInstallments=6, e use o valor DA PARCELA em amount.`,
        `5. Se um item extraído corresponder claramente a uma conta existente na lista (mesma descrição/fornecedor/tipo no mesmo mês ou valor muito próximo, ex: fatura de energia elétrica ou aluguel pendente), preencha matchedExistingId com o id correspondente e explique em matchReason.`,
        `6. Datas sempre no formato YYYY-MM-DD. Se o ano não estiver explícito no documento, infira usando ${refMonthStr.slice(0, 4)}.`,
      ]
        .filter(Boolean)
        .join("\n");

      const fileBlock =
        mimeType === "application/pdf"
          ? ({
              type: "document",
              mime_type: "application/pdf",
              data: cleanBase64,
            } as const)
          : ({
              type: "image",
              mime_type: mimeType,
              data: cleanBase64,
            } as const);

      const systemInstruction =
        "Você é um assistente especialista em leitura de documentos financeiros brasileiros (faturas de cartão, extratos bancários, boletos, comprovantes PIX e cupons fiscais). Extraia dados financeiros com máxima precisão em JSON estruturado.";

      const inputBlocks = [
        fileBlock as any,
        {
          type: "text",
          text: promptText,
        },
      ];

      const responseFormat = {
        type: "text" as const,
        mime_type: "application/json",
        schema: ANALYSIS_SCHEMA,
      };

      let interaction: any;
      try {
        // Try primary model without stalling 30s+ on 503 retries
        interaction = await ai.interactions.create(
          {
            model: "gemini-4-hydrogen",
            system_instruction: systemInstruction,
            input: inputBlocks,
            response_format: responseFormat,
            generation_config: { thinking_level: "low" },
            store: false,
          },
          { maxRetries: 0, timeout: 15000 }
        );
      } catch (primaryErr: unknown) {
        const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const shouldFallback =
          primaryMsg.includes("503") ||
          primaryMsg.includes("UNAVAILABLE") ||
          primaryMsg.includes("high demand") ||
          primaryMsg.includes("429") ||
          primaryMsg.includes("RESOURCE_EXHAUSTED") ||
          primaryMsg.toLowerCase().includes("timeout");

        if (!shouldFallback) {
          throw primaryErr;
        }

        console.warn("Primary model unavailable, falling back to gemini-3.5-flash-lite:", primaryMsg);
        interaction = await ai.interactions.create(
          {
            model: "gemini-3.5-flash-lite",
            system_instruction: systemInstruction,
            input: inputBlocks,
            response_format: responseFormat,
            store: false,
          },
          { maxRetries: 1, timeout: 25000 }
        );
      }

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        res.status(502).json({
          error: "Não foi possível interpretar o documento. Tente enviar uma imagem mais nítida ou outro PDF.",
        });
        return;
      }

      const parsed = JSON.parse(rawOutput);
      res.json(parsed);
    } catch (err: unknown) {
      console.error("Error analyzing document:", err);
      const errMsg = err instanceof Error ? err.message : String(err);

      if (errMsg === "GEMINI_API_KEY_MISSING") {
        res.status(500).json({
          error: "Chave da API Gemini não configurada no servidor (GEMINI_API_KEY).",
        });
        return;
      }

      if (errMsg.includes("403") || errMsg.includes("PERMISSION_DENIED") || errMsg.includes("API_KEY_INVALID")) {
        res.status(403).json({
          error: "Chave da API Gemini inválida ou sem permissão. Verifique em Settings > Secrets.",
        });
        return;
      }

      if (errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED")) {
        res.status(429).json({
          error: "Limite de requisições da API atingido temporariamente. Aguarde alguns instantes e tente novamente.",
        });
        return;
      }

      res.status(500).json({
        error: "Erro ao analisar documento com IA. Verifique se o PDF/imagem está legível e tente novamente.",
        details: errMsg,
      });
    }
  });

  // Explicit JSON 404 for unknown /api/* routes so Vite never serves HTML/empty on API errors
  app.all("/api/*", (_req: Request, res: Response) => {
    res.status(404).json({ error: "Rota de API não encontrada." });
  });

  // Mount Vite in development or serve built dist in production
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`FinanPlan server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
