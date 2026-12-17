import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import type { BookNumber, BookState, VolumeChronicle } from '../types/saga';
import { formatEur, type EffectiveBudgetSummary } from '../utils/costEstimator';
import { getBookValidationStats } from '../utils/storage';

export type WorkspaceTab = 'bible' | 'phase1' | 'phase2' | 'phase3' | 'export';

export interface BudgetBarProps {
  apiKeyReady: boolean;
  summary: EffectiveBudgetSummary;
  onUpdateBudget: (patch: { limitEur?: number; initialSpentEur?: number; resetTracked?: boolean }) => void;
}

export interface DriveStatusProps {
  connected: boolean;
  connecting: boolean;
  syncing: boolean;
  userEmail: string | null;
  lastSyncedAt: string | null;
  autoSyncEnabled: boolean;
  onConnect: () => void;
  onReconnect: () => void;
  onManualSave: () => void;
  onDisconnect: () => void;
}

interface TopBarProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  activeBook: BookNumber;
  onBookChange: (book: BookNumber) => void;
  books: Record<BookNumber, BookState>;
  chronicles: Partial<Record<BookNumber, VolumeChronicle>>;
  onExportBackup: () => void;
  drive: DriveStatusProps;
  budget: BudgetBarProps;
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onTabChange,
  activeBook,
  onBookChange,
  books,
  chronicles,
  onExportBackup,
  drive,
  budget,
}) => {
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [limitDraft, setLimitDraft] = useState(String(budget.summary.limitEur));
  const [initialDraft, setInitialDraft] = useState(String(budget.summary.initialSpentEur));
  const budgetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLimitDraft(budget.summary.limitEur.toFixed(2));
    setInitialDraft(budget.summary.initialSpentEur.toFixed(2));
  }, [budget.summary.limitEur, budget.summary.initialSpentEur, budgetOpen]);

  useEffect(() => {
    if (!budgetOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (budgetRef.current && !budgetRef.current.contains(e.target as Node)) {
        setBudgetOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [budgetOpen]);

  const handleSaveBudget = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedLimit = Number(limitDraft.replace(',', '.'));
    const parsedInitial = Number(initialDraft.replace(',', '.'));
    budget.onUpdateBudget({
      limitEur: Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : budget.summary.limitEur,
      initialSpentEur:
        Number.isFinite(parsedInitial) && parsedInitial >= 0
          ? parsedInitial
          : budget.summary.initialSpentEur,
    });
    setBudgetOpen(false);
  };

  const currentBook = books[activeBook];
  const currentValidation = getBookValidationStats(currentBook);

  const navItems: Array<{ id: WorkspaceTab; label: string; locked?: boolean }> = [
    { id: 'bible', label: 'Biblia y Crónicas' },
    { id: 'phase1', label: 'Fase 1 · Escaleta' },
    { id: 'phase2', label: 'Fase 2 · Producción', locked: !currentBook.phase1Approved },
    { id: 'phase3', label: 'Fase 3 · Ensamblaje Final', locked: !currentValidation.allValidated },
    { id: 'export', label: 'Exportación y Cierre' },
  ];

  const syncedTimeLabel = formatSyncTime(drive.lastSyncedAt);
  const hasHealthyCredit = budget.apiKeyReady && budget.summary.remainingEur >= 0.1;

  return (
    <div className="bg-[#0B0C0E] border-b border-[#22262E]">
      {/* Top Studio Header */}
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 sm:px-6 min-h-16 py-2 lg:py-0 max-w-[1680px] mx-auto">
        {/* Zone 1: Brand wordmark */}
        <button
          type="button"
          onClick={() => onTabChange('phase1')}
          className="font-editorial text-lg font-semibold tracking-tight text-[#F5F2EB] whitespace-nowrap shrink-0 hover:text-[#D4A359] transition-colors cursor-pointer"
        >
          Orquestador de Saga
        </button>

        {/* Zone 2: Workflow navigation links */}
        <nav aria-label="Navegación principal" className="flex items-center gap-5 lg:gap-6 overflow-x-auto">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative h-12 lg:h-16 flex items-center gap-1.5 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#F5F2EB]'
                    : 'text-[#8E939E] hover:text-[#DFDCD5]'
                }`}
              >
                {item.locked && <Lock className="w-3.5 h-3.5 text-[#757A85]" aria-hidden="true" />}
                <span>{item.label}</span>
                {isActive && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#D4A359]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Google Drive Sync + Export Backup */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!drive.connected ? (
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={drive.connecting}
                onClick={drive.onConnect}
                title="Conectar Google Drive para sincronizar en Libro_Trilogía «Claire y Ethan»"
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#1F1F1F] bg-[#FFFFFF] hover:bg-[#F3F4F6] border border-[#DADCE0] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {drive.connecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4285F4]" aria-hidden="true" />
                ) : (
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                )}
                <span>{drive.connecting ? 'Conectando...' : 'Conectar Carpeta Local'}</span>
              </button>

              <button
                type="button"
                disabled={drive.connecting}
                onClick={drive.onReconnect}
                title="Recargar estado desde data/orquestador_saga_claire_y_ethan_cloud.json"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#CBD1DC] hover:text-[#F5F2EB] bg-[#14171D] hover:bg-[#1C2029] border border-[#2A303C] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                <span>Recargar del Proyecto</span>
              </button>
            </div>
          ) : (
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <div
                title="Sincronizado con carpeta local data/ y libros/"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#A7F3D0] bg-[#0F241B] border border-[#226243] rounded-md whitespace-nowrap"
              >
                {drive.syncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#34D399]" aria-hidden="true" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                )}
                <span>
                  {drive.syncing
                    ? 'Sincronizando...'
                    : syncedTimeLabel
                      ? `Sincronizado en Proyecto · ${syncedTimeLabel}`
                      : 'Sincronizado en Proyecto'}
                </span>
              </div>

              <button
                type="button"
                disabled={drive.syncing}
                onClick={drive.onManualSave}
                title="Guardar ahora en data/ y libros/"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#E5FAF0] bg-[#143326] hover:bg-[#1B4634] border border-[#2A7250] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5 text-[#34D399]" aria-hidden="true" />
                <span>Guardar en Proyecto</span>
              </button>

              <button
                type="button"
                disabled={drive.syncing || drive.connecting}
                onClick={drive.onReconnect}
                title="Recargar estado desde data/orquestador_saga_claire_y_ethan_cloud.json"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#CBD1DC] hover:text-[#F5F2EB] bg-[#14171D] hover:bg-[#1C2029] border border-[#2A303C] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                <span>Recargar del Proyecto</span>
              </button>
            </div>
          )}

          {/* Local Mode Indicator (no API credit / balance UI) */}
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono rounded-md border bg-[#0F2019] border-[#215C41] text-[#A7F3D0] whitespace-nowrap">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" aria-hidden="true" />
            <span>Modo Local (Antigravity)</span>
          </div>

          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar Backup</span>
          </button>
        </div>
      </header>

      {/* Selector Superior de Volumen (Trilogía Claire y Ethan) */}
      <div className="border-t border-[#1B1E25] bg-[#101216]">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 py-2.5 grid grid-cols-1 md:grid-cols-3 gap-3">
          {([1, 2, 3] as BookNumber[]).map((num) => {
            const book = books[num];
            const isSelected = activeBook === num;
            const valStats = getBookValidationStats(book);
            const totalCount = book.chapters.length;
            const hasChronicle = Boolean(chronicles[num]);
            const allMiniReady =
              totalCount > 0 && book.chapters.every((c) => Boolean(c.miniBookExcerpts?.ES?.trim()));
            const isPhase1Ready = Boolean(
              allMiniReady && (!book.phase1Audit || book.phase1Audit.agent2B.score >= 6)
            );
            const isCert10 = Boolean(
              book.phase1Audit?.bothCertified &&
                book.phase1Audit.agent2A.score === 10 &&
                book.phase1Audit.agent2B.score === 10
            );

            const statusText = hasChronicle
              ? 'Cerrado · Crónica consolidada'
              : valStats.allValidated
                ? `Fase 3 lista · ${valStats.validated}/${totalCount} validados`
                : book.phase1Approved
                  ? `Fase 2 · ${valStats.validated}/${totalCount || book.targetChapterCount} validados`
                  : isCert10 && allMiniReady
                    ? `Fase 1 certificada 10/10 · ${totalCount} caps`
                    : isPhase1Ready
                      ? `Fase 1 lista para aprobar · ${totalCount} caps`
                      : totalCount > 0
                        ? `Fase 1 en progreso · ${totalCount} caps`
                        : `Pendiente · ${book.targetChapterCount} caps`;

            return (
              <button
                key={num}
                type="button"
                onClick={() => onBookChange(num)}
                className={`text-left px-4 py-2.5 rounded-md border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#171A20] border-[#D4A359]/60'
                    : 'bg-transparent border-[#22262E] hover:border-[#343A46] hover:bg-[#13161B]'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`text-xs font-mono tabular-nums flex items-center gap-1.5 ${
                      isSelected ? 'text-[#D4A359]' : 'text-[#848A96]'
                    }`}
                  >
                    <span>Libro {num}</span>
                    {drive.connected && isSelected && (
                      <Cloud className="w-3 h-3 text-[#34D399]" aria-hidden="true" />
                    )}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#8A909C] truncate">
                    {statusText}
                  </span>
                </div>
                <p
                  className={`font-editorial text-[14.5px] leading-snug mt-0.5 truncate ${
                    isSelected ? 'text-[#F5F2EB] font-medium' : 'text-[#B8B5AE]'
                  }`}
                  title={book.title}
                >
                  {book.title}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
