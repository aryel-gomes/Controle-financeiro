import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  X,
  FileText,
  Camera,
  Upload,
  Check,
  Sparkles,
  AlertCircle,
  RefreshCw,
  Image as ImageIcon,
  CreditCard as CardIcon,
  CheckCircle2,
  Trash2,
  ArrowRight,
  SwitchCamera,
  Receipt,
} from 'lucide-react';
import {
  CategoryId,
  CreditCard,
  PaymentMethod,
  Transaction,
  TransactionType,
} from '../types/finance';
import { DocumentImportActionItem } from '../hooks/useFinanceStore';
import { formatCurrency, formatDateBR } from '../utils/formatters';

interface DocumentScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: 'pdf' | 'camera';
  creditCards: CreditCard[];
  existingTransactions: Transaction[];
  selectedYear: number;
  selectedMonth: number;
  onApplyItems: (
    items: DocumentImportActionItem[]
  ) => Promise<{ createdCount: number; updatedCount: number }>;
}

interface AnalyzedItem {
  id: string;
  selected: boolean;
  mode: 'create' | 'update';
  targetExistingId: string;
  matchReason: string;
  possibleDuplicate: boolean;
  generateFutureInstallments: boolean;
  type: TransactionType;
  category: CategoryId;
  description: string;
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  cardName: string;
  currentInstallment: number;
  totalInstallments: number;
  isPaid: boolean;
  notes: string;
}

interface AnalysisResult {
  documentType: string;
  institutionOrStore: string;
  detectedCardName?: string;
  referenceMonth?: string;
  summaryNote: string;
  items: AnalyzedItem[];
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Falha ao ler arquivo.'));
      }
    };
    reader.onerror = () => reject(new Error('Erro ao processar arquivo.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageToBase64(file: Blob): Promise<{ base64: string; mimeType: string }> {
  const dataUrl = await fileToBase64(file);
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const maxDim = 1800;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ base64: dataUrl, mimeType: 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/jpeg', 0.86);
      resolve({ base64: compressed, mimeType: 'image/jpeg' });
    };
    img.onerror = () => {
      resolve({ base64: dataUrl, mimeType: file.type || 'image/jpeg' });
    };
    img.src = dataUrl;
  });
}

export const DocumentScannerModal: React.FC<DocumentScannerModalProps> = ({
  isOpen,
  onClose,
  initialMode = 'pdf',
  creditCards,
  existingTransactions,
  selectedYear,
  selectedMonth,
  onApplyItems,
}) => {
  const [sourceTab, setSourceTab] = useState<'pdf' | 'camera'>(initialMode);
  const [documentHint, setDocumentHint] = useState<string>('auto');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>('');

  // Live Camera state
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSourceTab(initialMode);
      setError(null);
      setSuccessInfo(null);
    } else {
      stopCamera();
      setAnalysis(null);
      setPreviewUrl(null);
      setSelectedFileName('');
    }
  }, [isOpen, initialMode]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  // Candidate pending/recent bills for matching & dropdown selection
  const candidateBills = useMemo(() => {
    const refMonthPrefix = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
    const sorted = [...existingTransactions].sort((a, b) => {
      // Prioritize unpaid bills and selected month
      if (a.isPaid !== b.isPaid) return a.isPaid ? 1 : -1;
      const aInMonth = a.date.startsWith(refMonthPrefix) ? 0 : 1;
      const bInMonth = b.date.startsWith(refMonthPrefix) ? 0 : 1;
      if (aInMonth !== bInMonth) return aInMonth - bInMonth;
      return b.date.localeCompare(a.date);
    });
    return sorted.slice(0, 80);
  }, [existingTransactions, selectedYear, selectedMonth]);

  if (!isOpen) return null;

  const startLiveCamera = async (mode: 'environment' | 'user' = facingMode) => {
    setError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      // Fallback cleanly to native mobile camera file input
      cameraFallbackInputRef.current?.click();
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setIsCameraOpen(true);

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      // If camera permission denied or unavailable inside desktop/iframe, use native file camera/capture input
      cameraFallbackInputRef.current?.click();
    }
  };

  const captureFromLiveCamera = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCamera();

    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        await processAndAnalyzeFile(blob, `comprovante_${Date.now()}.jpg`, 'image/jpeg');
      },
      'image/jpeg',
      0.88
    );
  };

  const processAndAnalyzeFile = async (
    file: Blob,
    fileName: string,
    explicitMime?: string
  ) => {
    setError(null);
    setSuccessInfo(null);
    setAnalysis(null);
    setSelectedFileName(fileName);

    const mimeType = explicitMime || file.type || (fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

    if (mimeType !== 'application/pdf' && !mimeType.startsWith('image/')) {
      setError('Formato não suportado. Selecione um arquivo PDF ou uma foto (JPG, PNG, WEBP).');
      return;
    }

    if (file.size > 18 * 1024 * 1024) {
      setError('Arquivo muito grande (máximo 18 MB).');
      return;
    }

    setIsAnalyzing(true);

    try {
      let base64Data = '';
      let finalMime = mimeType;

      if (mimeType.startsWith('image/')) {
        const compressed = await compressImageToBase64(file);
        base64Data = compressed.base64;
        finalMime = compressed.mimeType;
        setPreviewUrl(compressed.base64);
      } else {
        base64Data = await fileToBase64(file);
        setPreviewUrl(null);
      }

      const response = await fetch('/api/documents/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: base64Data,
          mimeType: finalMime,
          fileName,
          documentHint,
          referenceYear: selectedYear,
          referenceMonth: selectedMonth,
          existingCards: creditCards.map((c) => c.name),
          existingBills: candidateBills.map((b) => ({
            id: b.id,
            description: b.description,
            amount: b.amount,
            date: b.date,
            category: b.category,
            cardName: b.cardName,
            isPaid: b.isPaid,
          })),
        }),
      });

      const rawText = await response.text();
      let data: any = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }

      if (!response.ok) {
        throw new Error(
          data?.error ||
            (response.status === 413
              ? 'O arquivo é muito grande para envio. Tente reduzir a imagem ou enviar um PDF menor.'
              : response.status === 502 || response.status === 504
              ? 'O servidor demorou para responder. Aguarde alguns segundos e tente novamente.'
              : `Erro ao analisar documento (HTTP ${response.status}). Tente novamente.`)
        );
      }

      if (!data) {
        throw new Error(
          'O servidor retornou uma resposta vazia. Verifique sua conexão e tente novamente.'
        );
      }

      const rawItems = Array.isArray(data.items) ? data.items : [];
      const fallbackCard = data.detectedCardName || creditCards[0]?.name || 'Cartão';

      const mappedItems: AnalyzedItem[] = rawItems.map((item: any, index: number) => {
        const matchedTx = item.matchedExistingId
          ? existingTransactions.find((t) => t.id === item.matchedExistingId)
          : undefined;

        const amountNum = Number(item.amount) || 0;
        const dateStr =
          typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date)
            ? item.date
            : `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(
                new Date().getDate()
              ).padStart(2, '0')}`;

        // Duplicate heuristic if NOT matched as an unpaid bill to update
        const possibleDup =
          !matchedTx &&
          existingTransactions.some(
            (ex) =>
              ex.date.slice(0, 7) === dateStr.slice(0, 7) &&
              Math.abs(ex.amount - amountNum) < 0.05 &&
              ex.description.trim().toLowerCase() === String(item.description || '').trim().toLowerCase()
          );

        const resolvedMode: 'create' | 'update' = matchedTx ? 'update' : 'create';
        const resolvedCategory: CategoryId = item.category || 'general_expenses';
        const isCard = resolvedCategory === 'credit_card' || item.paymentMethod === 'credit_card';

        return {
          id: `ext-${Date.now()}-${index}`,
          selected: !possibleDup,
          mode: resolvedMode,
          targetExistingId: matchedTx?.id || '',
          matchReason: item.matchReason || (matchedTx ? `Corresponde a "${matchedTx.description}"` : ''),
          possibleDuplicate: possibleDup,
          generateFutureInstallments: false,
          type: item.type === 'income' ? 'income' : 'expense',
          category: resolvedCategory,
          description: String(item.description || 'Lançamento').trim(),
          amount: amountNum,
          date: dateStr,
          paymentMethod: item.paymentMethod || (isCard ? 'credit_card' : 'pix'),
          cardName: isCard ? item.cardName || fallbackCard : '',
          currentInstallment: Number(item.currentInstallment) || 1,
          totalInstallments: Number(item.totalInstallments) || 1,
          isPaid: Boolean(item.isPaid),
          notes: String(item.notes || (sourceTab === 'camera' ? 'Via foto de comprovante' : 'Via anexo PDF')),
        };
      });

      if (mappedItems.length === 0) {
        setError(
          'Nenhum valor financeiro claro foi encontrado neste arquivo. Tente enviar um PDF ou foto mais nítida.'
        );
      } else {
        setAnalysis({
          documentType: data.documentType || 'documento',
          institutionOrStore: data.institutionOrStore || 'Documento analisado',
          detectedCardName: data.detectedCardName || '',
          referenceMonth: data.referenceMonth || '',
          summaryNote: data.summaryNote || `${mappedItems.length} item(ns) identificado(s).`,
          items: mappedItems,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha ao processar documento.';
      setError(msg);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processAndAnalyzeFile(file, file.name, file.type);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.type === 'application/pdf') {
      setSourceTab('pdf');
    } else if (file.type.startsWith('image/')) {
      setSourceTab('camera');
    }
    await processAndAnalyzeFile(file, file.name, file.type);
  };

  const updateItem = (id: string, patch: Partial<AnalyzedItem>) => {
    setAnalysis((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
      };
    });
  };

  const removeItem = (id: string) => {
    setAnalysis((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        items: prev.items.filter((it) => it.id !== id),
      };
    });
  };

  const handleApplySelected = async () => {
    if (!analysis) return;
    const selectedItems = analysis.items.filter((i) => i.selected && i.amount > 0);
    if (selectedItems.length === 0) {
      setError('Selecione pelo menos 1 item válido para atualizar o aplicativo.');
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const payload: DocumentImportActionItem[] = selectedItems.map((item) => {
        const isCard = item.category === 'credit_card' || item.paymentMethod === 'credit_card';
        const hasInstallments = isCard && item.totalInstallments > 1;
        return {
          mode: item.mode === 'update' && item.targetExistingId ? 'update' : 'create',
          targetExistingId: item.targetExistingId || undefined,
          generateFutureInstallments:
            item.mode === 'create' &&
            hasInstallments &&
            item.generateFutureInstallments &&
            item.currentInstallment < item.totalInstallments,
          transaction: {
            type: item.type,
            category: item.category,
            description: item.description.trim() || 'Lançamento',
            amount: Number(item.amount) || 0,
            date: item.date,
            paymentMethod: item.paymentMethod,
            isPaid: item.isPaid,
            cardName: isCard ? item.cardName.trim() || creditCards[0]?.name || 'Cartão' : undefined,
            currentInstallment: hasInstallments ? item.currentInstallment : undefined,
            totalInstallments: hasInstallments ? item.totalInstallments : undefined,
            notes: item.notes.trim() || undefined,
          },
        };
      });

      const { createdCount, updatedCount } = await onApplyItems(payload);
      const parts: string[] = [];
      if (updatedCount > 0) parts.push(`${updatedCount} conta(s) atualizada(s)`);
      if (createdCount > 0) parts.push(`${createdCount} lançamento(s) adicionado(s)`);
      setSuccessInfo(`Pronto! ${parts.join(' e ')} com sincronização na nuvem.`);

      setTimeout(() => {
        setSuccessInfo(null);
        setAnalysis(null);
        onClose();
      }, 1600);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar no aplicativo.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedCount = analysis ? analysis.items.filter((i) => i.selected).length : 0;
  const selectedTotal = analysis
    ? analysis.items.filter((i) => i.selected).reduce((acc, i) => acc + (i.amount || 0), 0)
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/70 backdrop-blur-xs">
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 w-full max-w-3xl overflow-hidden animate-in fade-in zoom-in-95 duration-150 flex flex-col max-h-[92vh]"
        role="dialog"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Leitor Automático de PDF e Comprovantes
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                Anexe faturas, boletos ou tire foto do comprovante para atualizar suas contas sozinho
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-xl text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
              <span>{error}</span>
            </div>
          )}

          {successInfo && (
            <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{successInfo}</span>
            </div>
          )}

          {/* STEP 1: Upload / Camera Capture */}
          {!analysis && !isAnalyzing && (
            <div className="space-y-4">
              {/* Mode Switcher: PDF vs Photo */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    setSourceTab('pdf');
                  }}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
                    sourceTab === 'pdf'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Anexar Arquivo PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceTab('camera')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
                    sourceTab === 'camera'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Camera className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  <span>Foto do Comprovante</span>
                </button>
              </div>

              {/* Document Type Hint */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Que tipo de documento é este? (opcional)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: 'auto', label: 'Detectar Sozinho' },
                    { id: 'fatura de cartão de crédito', label: 'Fatura de Cartão' },
                    { id: 'boleto ou conta fixa a pagar', label: 'Boleto / Conta' },
                    { id: 'comprovante de pagamento ou PIX', label: 'Comprovante / PIX' },
                    { id: 'extrato bancário', label: 'Extrato Bancário' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDocumentHint(opt.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-all ${
                        documentHint === opt.id
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* PDF Dropzone */}
              {sourceTab === 'pdf' && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  onClick={() => pdfInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50/70 dark:bg-slate-950/60 hover:bg-emerald-50/30 dark:hover:bg-emerald-950/20 rounded-2xl p-7 sm:p-10 text-center cursor-pointer transition-all space-y-3"
                >
                  <div className="w-12 h-12 rounded-2xl bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                    <Upload className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Clique para selecionar um PDF ou arraste aqui
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Fatura de cartão (Nubank, Itaú, Inter, C6...), conta de luz/água, boleto ou comprovante bancário em PDF.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-xs font-bold rounded-xl shadow-xs">
                    <FileText className="w-3.5 h-3.5" />
                    <span>Escolher Arquivo PDF</span>
                  </span>
                </div>
              )}

              {/* Camera / Receipt Photo Mode */}
              {sourceTab === 'camera' && (
                <div className="space-y-3">
                  {isCameraOpen ? (
                    <div className="relative rounded-2xl overflow-hidden bg-black border border-slate-700">
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full max-h-[360px] object-cover"
                      />
                      <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="px-3 py-2 rounded-xl bg-slate-900/80 text-white text-xs font-semibold backdrop-blur-xs"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={captureFromLiveCamera}
                          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg flex items-center gap-2"
                        >
                          <Camera className="w-4 h-4" />
                          <span>Tirar Foto</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = facingMode === 'environment' ? 'user' : 'environment';
                            setFacingMode(next);
                            startLiveCamera(next);
                          }}
                          className="p-2.5 rounded-xl bg-slate-900/80 text-white backdrop-blur-xs"
                          title="Trocar câmera"
                        >
                          <SwitchCamera className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={handleDrop}
                      className="border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 rounded-2xl p-6 sm:p-8 text-center space-y-4"
                    >
                      <div className="w-12 h-12 rounded-2xl bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-400 flex items-center justify-center mx-auto">
                        <Camera className="w-6 h-6" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Fotografe o comprovante, cupom fiscal ou boleto
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                          O app lê o estabelecimento, valor, data e já identifica se alguma conta pendente foi paga.
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={() => startLiveCamera()}
                          className="w-full sm:w-auto px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-xl shadow-xs flex items-center justify-center gap-2 transition-colors"
                        >
                          <Camera className="w-4 h-4" />
                          <span>Tirar Foto com a Câmera</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => galleryInputRef.current?.click()}
                          className="w-full sm:w-auto px-5 py-2.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-colors"
                        >
                          <ImageIcon className="w-4 h-4 text-slate-500" />
                          <span>Escolher da Galeria</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Hidden file inputs */}
              <input
                ref={pdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={handleFileInputChange}
                className="hidden"
              />
              <input
                ref={cameraFallbackInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileInputChange}
                className="hidden"
              />
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileInputChange}
                className="hidden"
              />
            </div>
          )}

          {/* STEP 2: Analyzing Loader */}
          {isAnalyzing && (
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-4">
              <div className="relative">
                <div className="w-16 h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                  <RefreshCw className="w-7 h-7 animate-spin" />
                </div>
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Lendo informações de "{selectedFileName}"...
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                  Extraindo valores, datas, parcelas e verificando suas contas existentes para atualizar automaticamente.
                </p>
              </div>
            </div>
          )}

          {/* STEP 3: Review & Confirm Extracted Items */}
          {analysis && !isAnalyzing && (
            <div className="space-y-4">
              {/* Summary Header Card */}
              <div className="p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  {previewUrl ? (
                    <img
                      src={previewUrl}
                      alt="Comprovante"
                      className="w-12 h-12 rounded-xl object-cover border border-emerald-200 dark:border-emerald-800 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                      <Receipt className="w-5 h-5" />
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {analysis.institutionOrStore}
                      </span>
                      {analysis.detectedCardName && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                          Cartão: {analysis.detectedCardName}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {analysis.summaryNote}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setAnalysis(null);
                    setPreviewUrl(null);
                    setError(null);
                  }}
                  className="self-start sm:self-center px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
                >
                  Enviar Outro
                </button>
              </div>

              {/* Bulk Select Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setAnalysis((prev) =>
                        prev
                          ? { ...prev, items: prev.items.map((i) => ({ ...i, selected: true })) }
                          : null
                      )
                    }
                    className="text-emerald-600 dark:text-emerald-400 font-semibold hover:underline"
                  >
                    Marcar todos
                  </button>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAnalysis((prev) =>
                        prev
                          ? { ...prev, items: prev.items.map((i) => ({ ...i, selected: false })) }
                          : null
                      )
                    }
                    className="text-slate-500 dark:text-slate-400 font-semibold hover:underline"
                  >
                    Desmarcar todos
                  </button>
                </div>

                <div className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  {selectedCount} selecionado(s) · {formatCurrency(selectedTotal)}
                </div>
              </div>

              {/* Extracted Items List */}
              <div className="space-y-2.5">
                {analysis.items.map((item) => {
                  const matchedExisting = item.targetExistingId
                    ? existingTransactions.find((t) => t.id === item.targetExistingId)
                    : undefined;

                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-2xl border transition-all space-y-2.5 ${
                        item.selected
                          ? 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 shadow-2xs'
                          : 'bg-slate-50/70 dark:bg-slate-950/30 border-slate-200/50 dark:border-slate-800/40 opacity-60'
                      }`}
                    >
                      {/* Top row: Checkbox + Mode Badges + Delete */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) => updateItem(item.id, { selected: e.target.checked })}
                            className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {item.mode === 'update' ? 'Atualizar Conta Existente' : 'Novo Lançamento'}
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.possibleDuplicate && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-bold border border-amber-200 dark:border-amber-800">
                              Já existe parecido no mês
                            </span>
                          )}

                          {item.totalInstallments > 1 && (
                            <span className="px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-[10px] font-bold">
                              Parcela {item.currentInstallment}/{item.totalInstallments}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              updateItem(item.id, {
                                isPaid: !item.isPaid,
                              })
                            }
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors ${
                              item.isPaid
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                            }`}
                          >
                            {item.isPaid ? '✓ Pago / Recebido' : '⏳ Pendente'}
                          </button>

                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="p-1 text-slate-400 hover:text-rose-500 rounded-lg"
                            title="Remover item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Editable Fields Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-5">
                          <label className="block text-[10px] text-slate-400 mb-0.5">Descrição</label>
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => updateItem(item.id, { description: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="block text-[10px] text-slate-400 mb-0.5">Valor (R$)</label>
                          <input
                            type="number"
                            step="0.01"
                            value={item.amount}
                            onChange={(e) =>
                              updateItem(item.id, { amount: parseFloat(e.target.value) || 0 })
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>

                        <div className="sm:col-span-4">
                          <label className="block text-[10px] text-slate-400 mb-0.5">Data</label>
                          <input
                            type="date"
                            value={item.date}
                            onChange={(e) => updateItem(item.id, { date: e.target.value })}
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>

                      {/* Category, Type & Card Row */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <div className="sm:col-span-4">
                          <label className="block text-[10px] text-slate-400 mb-0.5">Categoria</label>
                          <select
                            value={item.category}
                            onChange={(e) => {
                              const nextCat = e.target.value as CategoryId;
                              const isIncome = [
                                'salary',
                                'commission',
                                'freelance',
                                'investments',
                                'other_income',
                              ].includes(nextCat);
                              updateItem(item.id, {
                                category: nextCat,
                                type: isIncome ? 'income' : 'expense',
                                paymentMethod:
                                  nextCat === 'credit_card'
                                    ? 'credit_card'
                                    : nextCat === 'fixed_debt'
                                    ? 'boleto'
                                    : item.paymentMethod,
                                cardName:
                                  nextCat === 'credit_card' && !item.cardName
                                    ? creditCards[0]?.name || 'Cartão'
                                    : item.cardName,
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                          >
                            <optgroup label="Saídas (Despesas)">
                              <option value="credit_card">Cartão de Crédito</option>
                              <option value="fixed_debt">Dívida Fixa / Conta</option>
                              <option value="general_expenses">Gasto Variável</option>
                            </optgroup>
                            <optgroup label="Entradas (Receitas)">
                              <option value="salary">Salário</option>
                              <option value="commission">Comissão</option>
                              <option value="freelance">Extra / Freelance</option>
                              <option value="other_income">Outra Entrada</option>
                            </optgroup>
                          </select>
                        </div>

                        {item.category === 'credit_card' && (
                          <div className="sm:col-span-4">
                            <label className="block text-[10px] text-slate-400 mb-0.5">Cartão</label>
                            <div className="relative">
                              <CardIcon className="w-3.5 h-3.5 absolute left-2 top-2 text-purple-500" />
                              <input
                                type="text"
                                list={`cards-list-${item.id}`}
                                value={item.cardName}
                                onChange={(e) => updateItem(item.id, { cardName: e.target.value })}
                                placeholder="Ex: Nubank"
                                className="w-full pl-7 pr-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-purple-500"
                              />
                              <datalist id={`cards-list-${item.id}`}>
                                {creditCards.map((c) => (
                                  <option key={c.id} value={c.name} />
                                ))}
                              </datalist>
                            </div>
                          </div>
                        )}

                        <div
                          className={
                            item.category === 'credit_card' ? 'sm:col-span-4' : 'sm:col-span-8'
                          }
                        >
                          <label className="block text-[10px] text-slate-400 mb-0.5">
                            Ação no App
                          </label>
                          <select
                            value={item.mode === 'update' ? item.targetExistingId : '__create__'}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__create__') {
                                updateItem(item.id, { mode: 'create', targetExistingId: '' });
                              } else {
                                updateItem(item.id, { mode: 'update', targetExistingId: val });
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                          >
                            <option value="__create__">+ Criar como novo lançamento</option>
                            {candidateBills.length > 0 && (
                              <optgroup label="Atualizar conta existente no app">
                                {candidateBills.map((bill) => (
                                  <option key={bill.id} value={bill.id}>
                                    Atualizar: {bill.description} ({formatCurrency(bill.amount)} ·{' '}
                                    {formatDateBR(bill.date)} · {bill.isPaid ? 'Pago' : 'Pendente'})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>
                      </div>

                      {/* Match explanation banner */}
                      {item.mode === 'update' && matchedExisting && (
                        <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>
                            {item.matchReason || 'Conta encontrada:'} <strong>{matchedExisting.description}</strong> ({formatCurrency(matchedExisting.amount)}) será atualizada para{' '}
                            <strong>{formatCurrency(item.amount)}</strong> ({item.isPaid ? 'Pago' : 'Pendente'}).
                          </span>
                        </div>
                      )}

                      {/* Future Installments option */}
                      {item.mode === 'create' &&
                        item.category === 'credit_card' &&
                        item.totalInstallments > 1 &&
                        item.currentInstallment < item.totalInstallments && (
                          <label className="flex items-center gap-2 text-[11px] text-purple-700 dark:text-purple-300 font-medium cursor-pointer pt-0.5">
                            <input
                              type="checkbox"
                              checked={item.generateFutureInstallments}
                              onChange={(e) =>
                                updateItem(item.id, {
                                  generateFutureInstallments: e.target.checked,
                                })
                              }
                              className="rounded border-purple-300 dark:border-purple-700 text-purple-600 w-3.5 h-3.5"
                            />
                            <span>
                              Projetar automaticamente as próximas parcelas ({item.currentInstallment + 1}/
                              {item.totalInstallments} até {item.totalInstallments}/{item.totalInstallments}) nos meses seguintes
                            </span>
                          </label>
                        )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            Fechar
          </button>

          {analysis && !isAnalyzing && (
            <button
              type="button"
              disabled={isSaving || selectedCount === 0}
              onClick={handleApplySelected}
              className="px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-sm flex items-center gap-2 transition-colors"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Atualizando contas...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Atualizar App ({selectedCount})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
