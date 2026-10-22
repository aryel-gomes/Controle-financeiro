import React, { useState, useEffect } from 'react';
import {
  Share2,
  Copy,
  Check,
  Smartphone,
  Laptop,
  QrCode,
  Download,
  Users,
  ShieldCheck,
  X,
  ExternalLink,
  MessageCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  deferredPrompt?: any;
  onInstallApp?: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  isOpen,
  onClose,
  deferredPrompt,
  onInstallApp,
}) => {
  const { account } = useAuth();
  const [activeTab, setActiveTab] = useState<'invite' | 'sync' | 'install'>('invite');
  const [copied, setCopied] = useState(false);

  const appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://finanplan.app';

  if (!isOpen) return null;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // fallback
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'FinanPlan - Gestão Financeira Pessoal',
          text: 'Estou usando o FinanPlan para organizar minhas finanças e cartões! Você pode criar sua conta gratuita e privada aqui:',
          url: appUrl,
        });
      } catch {
        // Ignored if user cancels share sheet
      }
    } else {
      handleCopyLink();
    }
  };

  const handleWhatsAppShare = () => {
    const text = encodeURIComponent(
      `Oi! Estou usando o FinanPlan para gerenciar minhas finanças e cartões de crédito. Você pode criar sua conta individual e gratuita no app por este link:\n${appUrl}`
    );
    window.open(`https://api.whatsapp.com/send?text=${text}`, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150">
      <div
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[92vh]"
        role="dialog"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>Compartilhar & Acessar no Celular</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Acesse em múltiplos aparelhos e convide amigos
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/40 p-1.5 gap-1 shrink-0 text-xs font-semibold">
          <button
            onClick={() => setActiveTab('invite')}
            className={`flex-1 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'invite'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-bold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Convidar Amigo(a)</span>
          </button>
          <button
            onClick={() => setActiveTab('sync')}
            className={`flex-1 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'sync'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-bold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Sincronizar Meus Aparelhos</span>
          </button>
          <button
            onClick={() => setActiveTab('install')}
            className={`flex-1 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeTab === 'install'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-bold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Baixar App (PWA)</span>
          </button>
        </div>

        {/* Tab Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* TAB 1: CONVIDAR AMIGO(A) */}
          {activeTab === 'invite' && (
            <div className="space-y-4">
              <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-xs space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Contas 100% Individuais e Separadas</span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed text-[11px]">
                  Sua amiga poderá criar a própria conta individual e gratuita no celular ou no computador. Ela gerencia o dinheiro e cartões dela, e você o seu. <strong>Ninguém vê os dados do outro!</strong>
                </p>
              </div>

              {/* Share Actions */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Link de Acesso Direto:
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={appUrl}
                    className="flex-1 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-700 dark:text-slate-300 font-mono select-all"
                  />
                  <button
                    onClick={handleCopyLink}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copiado!' : 'Copiar'}</span>
                  </button>
                </div>
              </div>

              {/* Fast Sharing Buttons */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  onClick={handleWhatsAppShare}
                  className="w-full py-2.5 px-3 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-emerald-500" />
                  <span>Enviar no WhatsApp</span>
                </button>

                <button
                  onClick={handleNativeShare}
                  className="w-full py-2.5 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Share2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <span>Outros Aplicativos</span>
                </button>
              </div>

              {/* QR Code Section */}
              <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 rounded-xl flex items-center gap-4">
                <div className="w-24 h-24 bg-white p-2 rounded-xl border border-slate-200 shadow-xs shrink-0 flex items-center justify-center">
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(
                      appUrl
                    )}`}
                    alt="QR Code FinanPlan"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <QrCode className="w-4 h-4 text-emerald-500" />
                    <span>Abrir direto pela câmera</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Sua amiga só precisa apontar a câmera do celular para este código para abrir o FinanPlan instantaneamente!
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: SINCRONIZAR CELULAR E COMPUTADOR */}
          {activeTab === 'sync' && (
            <div className="space-y-4">
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-xs space-y-1">
                <span className="font-bold text-emerald-800 dark:text-emerald-300">
                  Sincronização em Tempo Real Ativa
                </span>
                <p className="text-slate-600 dark:text-slate-300 text-[11px] leading-relaxed">
                  Qualquer lançamento ou pagamento feito no seu celular atualiza na hora na tela do seu computador, e vice-versa!
                </p>
              </div>

              <div className="space-y-2.5">
                <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Como usar nos seus dois aparelhos:
                </h4>

                <div className="space-y-2 text-xs">
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-start gap-3">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                      1
                    </span>
                    <div>
                      <strong className="text-slate-900 dark:text-white block">
                        Abra o link no celular ou PC
                      </strong>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {appUrl}
                      </span>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-start gap-3">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                      2
                    </span>
                    <div>
                      <strong className="text-slate-900 dark:text-white block">
                        Faça login com seu usuário
                      </strong>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Seu usuário atual é:{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400 font-bold">
                          {account?.username || 'aryelgomes1'}
                        </strong>
                      </span>
                    </div>
                  </div>

                  <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-start gap-3">
                    <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold shrink-0 mt-0.5">
                      3
                    </span>
                    <div>
                      <strong className="text-slate-900 dark:text-white block">
                        Pronto! Tudo sincronizado
                      </strong>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Você pode lançar compras na rua pelo celular e planejar o orçamento no computador.
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={handleCopyLink}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Link Copiado!' : 'Copiar Link para Acessar no Outro Aparelho'}</span>
              </button>
            </div>
          )}

          {/* TAB 3: BAIXAR APP (PWA) */}
          {activeTab === 'install' && (
            <div className="space-y-4">
              <div className="text-center p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center">
                  <Download className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Instalar FinanPlan como Aplicativo
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Instale na tela inicial do seu celular ou no computador para abrir em tela cheia com 1 toque!
                </p>

                {deferredPrompt && onInstallApp && (
                  <button
                    onClick={onInstallApp}
                    className="mt-3 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-emerald-950/20 inline-flex items-center gap-2 transition-transform active:scale-95"
                  >
                    <Download className="w-4 h-4" />
                    <span>Instalar Aplicativo Agora</span>
                  </button>
                )}
              </div>

              {/* Instructions for Android / PC and iOS */}
              <div className="space-y-3 pt-1">
                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                    <Smartphone className="w-4 h-4 text-emerald-500" />
                    <span>No Android (Google Chrome):</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Toque nos 3 pontinhos no canto superior direito do navegador e selecione <strong>"Instalar aplicativo"</strong> ou <strong>"Adicionar à tela inicial"</strong>.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                    <Smartphone className="w-4 h-4 text-emerald-500" />
                    <span>No iPhone / iPad (Safari):</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Toque no botão de <strong>Compartilhar</strong> (o ícone de quadrado com uma seta para cima) na barra inferior do Safari e escolha <strong>"Adicionar à Tela de Início"</strong>.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                    <Laptop className="w-4 h-4 text-emerald-500" />
                    <span>No Computador (Chrome / Edge):</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Clique no ícone de computador/instalação que aparece no canto direito da barra de endereços para ter o app fixado na sua área de trabalho.
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
