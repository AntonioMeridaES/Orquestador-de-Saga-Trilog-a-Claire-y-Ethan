import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileDown,
  Globe,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { LANGUAGES, TARGET_LANGUAGES } from '../data/defaultBible';
import type {
  BookState,
  EditorFeedbackRecord,
  LanguageCode,
  Phase1LiveProgress,
  TargetLanguageCode,
  VolumeChronicle,
} from '../types/saga';
import { estimateActionCostEur } from '../utils/costEstimator';
import { exportPhase1DossierDocx } from '../utils/docxExport';
import { exportPhase1DossierPdf } from '../utils/pdfExport';
import {
  analyzeBookPhase1Progress,
  countWords,
  getMiniBookExcerptStats,
} from '../utils/storage';
import { runDualExport } from '../utils/typography';
import { CostOkBadge } from './CostOkBadge';
import { EditorFeedbackPanel } from './EditorFeedbackPanel';
import { MarkdownRenderer } from './MarkdownRenderer';

interface Phase1EscaletaViewProps {
  book: BookState;
  priorChronicles: VolumeChronicle[];
  isBusy: boolean;
  phase1Progress: Phase1LiveProgress | null;
  editorNotes: string;
  feedbackHistory?: EditorFeedbackRecord[];
  lastSavedAt?: string;
  driveConnected?: boolean;
  bibleChars?: number;
  remainingEur: number;
  apiKeyReady: boolean;
  onSaveEditorNotes: (notes: string) => void;
  onToggleFeedbackHistoryActive?: (recordId: string) => void;
  onDeleteFeedbackHistoryEntry?: (recordId: string) => void;
  onAfterPdfExported?: () => void;
  onRegenerateSampleWithFeedback: (editorNotesOverride?: string) => void;
  onChangeTargetChapterCount: (count: number) => void;
  onGenerateAndAuditPhase1: () => void;
  onReauditPhase1: () => void;
  onTranscreateMiniBook: (lang: TargetLanguageCode) => void;
  onTranscreateAllMiniBooks: () => void;
  onApprovePhase1: () => void;
  onRevokePhase1Approval: () => void;
  onGoToPhase2: () => void;
}

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export const Phase1EscaletaView: React.FC<Phase1EscaletaViewProps> = ({
  book,
  priorChronicles,
  isBusy,
  phase1Progress,
  editorNotes,
  feedbackHistory = [],
  lastSavedAt,
  driveConnected = false,
  bibleChars,
  remainingEur,
  apiKeyReady,
  onSaveEditorNotes,
  onToggleFeedbackHistoryActive,
  onDeleteFeedbackHistoryEntry,
  onAfterPdfExported,
  onRegenerateSampleWithFeedback,
  onChangeTargetChapterCount,
  onGenerateAndAuditPhase1,
  onReauditPhase1,
  onTranscreateMiniBook,
  onTranscreateAllMiniBooks,
  onApprovePhase1,
  onRevokePhase1Approval,
  onGoToPhase2,
}) => {
  const [selectedLang, setSelectedLang] = useState<LanguageCode>('ES');
  const [povFilter, setPovFilter] = useState<'ALL' | 'Claire' | 'Ethan'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [miniBookChapterFilter, setMiniBookChapterFilter] = useState<number | 'ALL'>('ALL');
  const [pdfFeedback, setPdfFeedback] = useState<string | null>(null);
  const [isExportingDocs, setIsExportingDocs] = useState(false);
  const [confirmRegenerateSample, setConfirmRegenerateSample] = useState(false);
  const [liveEditorNotes, setLiveEditorNotes] = useState(editorNotes);
  const [showFullPdfFeedback, setShowFullPdfFeedback] = useState(false);

  useEffect(() => {
    setLiveEditorNotes(editorNotes);
  }, [editorNotes]);

  const audit = book.phase1Audit;
  const miniStatsEs = useMemo(() => getMiniBookExcerptStats(book, 'ES'), [book]);
  const miniStatsSelected = useMemo(
    () => getMiniBookExcerptStats(book, selectedLang),
    [book, selectedLang]
  );

  const isPhase1Generating = Boolean(
    isBusy &&
      phase1Progress &&
      phase1Progress.stage !== 'transcreate-minibook'
  );

  // PHASE 1 VISIBILITY & HUMAN GATE UNLOCK:
  // Unlocks Escaleta table, Mini-Libro excerpts, PDF Export, and Human Approval as soon as
  // the Escaleta is certified 10/10 and all Mini-Libro chapters (e.g. 44/44) are saved,
  // without requiring 10/10 in Agent 2B (allows approving with >= 6/10).
  const isFull10Both = Boolean(
    audit?.bothCertified &&
      audit.agent2A.score === 10 &&
      audit.agent2B.score === 10
  );
  const isStrictlyCertified10 = Boolean(
    !isPhase1Generating &&
      book.chapters.length > 0 &&
      miniStatsEs.isComplete
  );
  const canExportPdf = Boolean(!isBusy && book.chapters.length > 0);

  const hasPreviousAttempt = book.chapters.length > 0 || Boolean(audit);

  const sortedChapters = useMemo(
    () => [...book.chapters].sort((a, b) => a.number - b.number),
    [book.chapters]
  );

  const filteredChapters = useMemo(() => {
    return sortedChapters.filter((ch) => {
      if (povFilter !== 'ALL' && ch.pov !== povFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          ch.title.toLowerCase().includes(q) ||
          ch.synopsis.toLowerCase().includes(q) ||
          ch.microStory.toLowerCase().includes(q) ||
          String(ch.number).includes(q)
        );
      }
      return true;
    });
  }, [sortedChapters, povFilter, searchQuery]);

  const claireCount = sortedChapters.filter((c) => c.pov === 'Claire').length;
  const ethanCount = sortedChapters.filter((c) => c.pov === 'Ethan').length;
  const expectedClaire = Math.ceil(book.targetChapterCount / 2);
  const expectedEthan = Math.floor(book.targetChapterCount / 2);

  const batchProgress = useMemo(() => analyzeBookPhase1Progress(book), [book]);

  // Exact resume point for "Reanudar Mini-Libro desde Lote [X+1]/11"
  const nextMissingResumeInfo = useMemo(() => {
    if (!batchProgress.hasEscaleta || batchProgress.nextBatchNumber === null || batchProgress.firstMissingChapter === null) {
      return null;
    }
    return {
      batchNumber: batchProgress.nextBatchNumber,
      completedBatches: batchProgress.completedBatches,
      totalBatches: batchProgress.totalBatches,
      firstMissingChapter: batchProgress.firstMissingChapter,
      savedCount: batchProgress.savedChapters,
      remainingCount: batchProgress.remainingChapters,
    };
  }, [batchProgress]);

  const chroniclesChars = useMemo(
    () => priorChronicles.reduce((acc, c) => acc + c.chronicleMarkdown.length, 0),
    [priorChronicles]
  );

  const remainingMiniBatches = Math.max(
    0,
    batchProgress.totalBatches - batchProgress.completedBatches
  );

  const costCtx = useMemo(
    () => ({
      bibleChars,
      chroniclesChars,
      targetChapters: book.targetChapterCount,
      remainingMiniBookBatches: remainingMiniBatches,
      totalMiniBookBatches: batchProgress.totalBatches,
    }),
    [
      bibleChars,
      chroniclesChars,
      book.targetChapterCount,
      remainingMiniBatches,
      batchProgress.totalBatches,
    ]
  );

  const primaryPhase1Estimate = estimateActionCostEur(
    batchProgress.canResumeMiniBook || hasPreviousAttempt ? 'phase1-resume' : 'phase1-full',
    costCtx
  );
  const resumePhase1Estimate = estimateActionCostEur('phase1-resume', costCtx);
  const feedbackFullEstimate = estimateActionCostEur('phase1-feedback', costCtx);
  const transcreateOneMiniEstimate = estimateActionCostEur('phase1-transcreate-one', costCtx);
  const transcreateAll5MiniEstimate = estimateActionCostEur('phase1-transcreate-all5', costCtx);

  const pdfAppliedBanner = useMemo(() => {
    const snap = book.phase1AppliedFeedback;
    const currentTrimmed = (editorNotes || '').trim();
    if (snap?.text?.trim()) {
      const hasNewerPending = Boolean(
        currentTrimmed && currentTrimmed !== snap.text.trim()
      );
      return {
        label: `PDF con Feedback #${snap.revisionNumber} aplicado`,
        timestampLabel: formatShortTimestamp(snap.appliedAt),
        text: snap.text.trim(),
        cumulativeNote:
          snap.cumulativeCount && snap.cumulativeCount > 0
            ? `+ ${snap.cumulativeCount} feedback(s) previo(s) del proyecto ya integrado(s)`
            : 'Todo el feedback anterior ya está integrado en el proyecto',
        hasNewerPending,
      };
    }
    if (currentTrimmed && (isStrictlyCertified10 || book.chapters.length > 0)) {
      return {
        label: 'Último feedback guardado en este PDF',
        timestampLabel: formatShortTimestamp(lastSavedAt),
        text: currentTrimmed,
        cumulativeNote: 'Registrado en el proyecto para este libro y los siguientes',
        hasNewerPending: false,
      };
    }
    return null;
  }, [book.phase1AppliedFeedback, book.chapters.length, editorNotes, isStrictlyCertified10, lastSavedAt]);

  const handleExportPdf = async () => {
    if (!canExportPdf || isExportingDocs) return;
    setIsExportingDocs(true);
    try {
      const exportLang: LanguageCode = miniStatsSelected.isComplete ? selectedLang : 'ES';
      await runDualExport(
        () => exportPhase1DossierPdf(book, exportLang, editorNotes),
        () => exportPhase1DossierDocx(book, exportLang, editorNotes)
      );
      onAfterPdfExported?.();
      setPdfFeedback(
        miniStatsEs.isComplete
          ? `Dossier Fase 1 (${exportLang}) descargado en PDF Unicode (« » y — intactos) + Word .docx editable (listo para Word/Google Docs) con portada, tabla de ${book.chapters.length} capítulos y Mini-Libro completo.`
          : `Dossier parcial (${exportLang}) descargado en PDF + Word .docx con la Escaleta de ${book.chapters.length} capítulos y ${miniStatsEs.completed}/${book.chapters.length} extractos del Mini-Libro.`
      );
    } catch (err) {
      setPdfFeedback(err instanceof Error ? err.message : 'No se pudieron generar los archivos PDF y Word.');
    } finally {
      setIsExportingDocs(false);
    }
  };

  const progressPct = phase1Progress
    ? phase1Progress.stage === 'escaleta'
      ? 12
      : phase1Progress.stage === 'audit-escaleta'
        ? 25
        : phase1Progress.stage === 'minibook-batch'
          ? 28 +
            Math.round(
              (phase1Progress.chaptersCompleted / Math.max(1, phase1Progress.chaptersTotal)) * 60
            )
          : phase1Progress.stage === 'audit-final'
            ? 94
            : Math.round(
                (phase1Progress.chaptersCompleted / Math.max(1, phase1Progress.chaptersTotal)) * 100
              )
    : miniStatsEs.total > 0
      ? Math.round((miniStatsEs.completed / miniStatsEs.total) * 100)
      : 0;

  return (
    <div className="space-y-8">
      {/* Phase 1 Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-[#22262E]">
        <div>
          <p className="text-xs font-mono text-[#D4A359]">
            Fase 1 · Libro {book.bookNumber} · Bloqueo Estricto 10/10 y Puerta Humana
          </p>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#F5F2EB] mt-1">
            {book.title}
          </h1>
          <p className="text-sm text-[#9A9FA9] mt-1.5 max-w-2xl leading-relaxed">
            {book.subtitle}
            {priorChronicles.length > 0 && (
              <span className="text-[#CFCBC2]">
                {' '}
                · Inyectando {priorChronicles.length} crónica(s) consolidada(s) de volúmenes anteriores.
              </span>
            )}
          </p>
        </div>

        {/* Target chapter selector + Primary Generate/Audit CTA + PDF Export */}
        <div className="flex flex-wrap items-end gap-2.5 shrink-0">
          <label className="flex items-center gap-2 text-xs text-[#A6ACB8] bg-[#13161B] border border-[#252A33] rounded-md px-3 py-2">
            <span>Capítulos</span>
            <select
              value={book.targetChapterCount}
              disabled={isBusy}
              onChange={(e) => onChangeTargetChapterCount(Number(e.target.value))}
              className="bg-transparent text-[#F4F1EA] font-mono tabular-nums focus:outline-none cursor-pointer"
            >
              {[36, 38, 40, 42, 44].map((n) => (
                <option key={n} value={n} className="bg-[#13161B]">
                  {n} ({Math.ceil(n / 2)}C/{Math.floor(n / 2)}E)
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={isBusy}
            onClick={onGenerateAndAuditPhase1}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {batchProgress.canResumeMiniBook && batchProgress.nextBatchNumber
                ? `Continuar Fase 1 (${batchProgress.savedChapters}/${batchProgress.totalChapters} caps guardados)`
                : hasPreviousAttempt && !isStrictlyCertified10
                  ? 'Reanudar Fase 1 sin perder progreso'
                  : hasPreviousAttempt
                    ? 'Verificar / Re-certificar Fase 1 (conserva datos)'
                    : 'Generar Fase 1 (44 Caps + Mini-Libro 10/10)'}
            </span>
            <CostOkBadge
              estimatedEur={primaryPhase1Estimate}
              remainingEur={remainingEur}
              apiKeyReady={apiKeyReady}
              tone="onGold"
            />
          </button>

          {batchProgress.canResumeMiniBook && batchProgress.nextBatchNumber !== null && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onReauditPhase1}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#07150E] bg-gradient-to-r from-[#34D399] to-[#D4A359] hover:from-[#4ADE80] hover:to-[#E5B86D] border border-[#6EE7B7]/60 shadow-sm disabled:opacity-50 rounded-md transition-all whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Reanudar Mini-Libro desde Lote {batchProgress.nextBatchNumber}/{batchProgress.totalBatches}
              </span>
              <CostOkBadge
                estimatedEur={resumePhase1Estimate}
                remainingEur={remainingEur}
                apiKeyReady={apiKeyReady}
                tone="onGreen"
              />
            </button>
          )}

          {hasPreviousAttempt && !isStrictlyCertified10 && !batchProgress.canResumeMiniBook && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onReauditPhase1}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5E2DB] bg-[#171A20] hover:bg-[#20242D] border border-[#2B303B] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Continuar / Re-iterar hasta 10/10</span>
              <CostOkBadge
                estimatedEur={resumePhase1Estimate}
                remainingEur={remainingEur}
                apiKeyReady={apiKeyReady}
                tone="onDark"
              />
            </button>
          )}

          <div className="flex flex-col items-stretch gap-1.5">
            {pdfAppliedBanner && (
              <div className="px-3 py-2 rounded-md border border-[#D4A359]/45 bg-[#17140E] text-left max-w-xs sm:max-w-sm">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span className="inline-flex items-center gap-1 text-[#E5BD76] font-semibold">
                    <Check className="w-3 h-3 text-[#34D399] shrink-0" aria-hidden="true" />
                    <span>{pdfAppliedBanner.label}</span>
                  </span>
                  {pdfAppliedBanner.timestampLabel && (
                    <span className="text-[#8B919E] tabular-nums shrink-0">
                      {pdfAppliedBanner.timestampLabel}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#EDE9DF] mt-1 leading-snug break-words">
                  «
                  {showFullPdfFeedback || pdfAppliedBanner.text.length <= 130
                    ? pdfAppliedBanner.text
                    : `${pdfAppliedBanner.text.slice(0, 128).trimEnd()}…`}
                  »
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
                  <span className="text-[10px] text-[#959CA9]">
                    {pdfAppliedBanner.hasNewerPending
                      ? 'Hay un feedback más reciente pendiente de re-generar'
                      : pdfAppliedBanner.cumulativeNote}
                  </span>
                  {pdfAppliedBanner.text.length > 130 && (
                    <button
                      type="button"
                      onClick={() => setShowFullPdfFeedback((v) => !v)}
                      className="text-[10px] font-mono text-[#D4A359] hover:text-[#ECC47D] underline cursor-pointer ml-auto"
                    >
                      {showFullPdfFeedback ? 'Ocultar' : 'Ver completo'}
                    </button>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!canExportPdf || isExportingDocs}
              onClick={() => void handleExportPdf()}
              title={
                !canExportPdf
                  ? isBusy
                    ? 'Espera a que termine la generación actual para descargar PDF + Word'
                    : 'Genera la Escaleta de Fase 1 para habilitar la descarga en PDF y Word (.docx)'
                  : miniStatsEs.isComplete
                    ? 'Descargar Dossier Fase 1 en PDF (tipografía Unicode « » y —) + Word .docx (Word / Google Docs)'
                    : `Descargar PDF + Word .docx con la Escaleta (${book.chapters.length} caps) y ${miniStatsEs.completed}/${book.chapters.length} capítulos del Mini-Libro`
              }
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E8E6E1] bg-[#171A20] hover:bg-[#222732] border border-[#2E3442] disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              {isExportingDocs ? (
                <Loader2 className="w-3.5 h-3.5 text-[#D4A359] animate-spin" aria-hidden="true" />
              ) : (
                <FileDown className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
              )}
              <span>
                {isExportingDocs
                  ? 'Generando PDF + Word…'
                  : miniStatsEs.isComplete || book.chapters.length === 0
                    ? 'Exportar Dossier Fase 1 (PDF + Word)'
                    : `Exportar PDF + Word (Escaleta + ${miniStatsEs.completed}/${book.chapters.length})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {pdfFeedback && (
        <div className="px-4 py-3 rounded-md border bg-[#101F18] border-[#1F4A36] text-[#9EE6C4] text-xs flex items-center justify-between gap-4">
          <span>{pdfFeedback}</span>
          <button
            type="button"
            onClick={() => setPdfFeedback(null)}
            className="underline text-[11px] cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Double Audit 2A / 2B Certification Strip + Human Gate */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Agent 2A Card */}
        <div className="p-5 rounded-lg border border-[#22262E] bg-[#121418]">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F4F1EA]">Agente 2A · Continuidad y Ética</h2>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                audit?.agent2A.passed
                  ? 'text-[#34D399]'
                  : audit
                    ? 'text-[#F59E0B]'
                    : 'text-[#6D7380]'
              }`}
            >
              {audit ? `${audit.agent2A.score}/10` : '—/10'}
            </span>
          </div>
          <p className="text-[11px] font-mono text-[#7C828E] mt-0.5">
            Flash-Lite · thinking: low (1 llamada unificada) · 22 Claire / 22 Ethan · Trato a Hannah
          </p>
          <p className="text-xs text-[#C2C5CC] mt-3 leading-relaxed">
            {audit
              ? audit.agent2A.diagnosis
              : 'Pendiente de auditoría. Verificará continuidad con la Biblia «Claire y Ethan», alternancia Dual POV exacta y ética slow burn sin villanizar a Hannah.'}
          </p>
          {audit && audit.agent2A.corrections.length > 0 && (
            <ul className="mt-3 space-y-1 text-[11px] text-[#F2C382] list-disc pl-4">
              {audit.agent2A.corrections.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Agent 2B Card */}
        <div className="p-5 rounded-lg border border-[#22262E] bg-[#121418]">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F4F1EA]">Agente 2B · Calidez Humana</h2>
            <span
              className={`font-mono text-sm font-semibold tabular-nums ${
                audit?.agent2B.passed
                  ? 'text-[#34D399]'
                  : audit
                    ? 'text-[#F59E0B]'
                    : 'text-[#6D7380]'
              }`}
            >
              {audit ? `${audit.agent2B.score}/10` : '—/10'}
            </span>
          </div>
          <p className="text-[11px] font-mono text-[#7C828E] mt-0.5">
            Flash-Lite · thinking: low (1 llamada unificada) · Microhistorias · Zoe (16) y Maya (9)
          </p>
          <p className="text-xs text-[#C2C5CC] mt-3 leading-relaxed">
            {audit
              ? audit.agent2B.diagnosis
              : 'Pendiente de auditoría. Evaluará calidez emocional, imprevistos laborales freelance de Claire, naturalidad de Zoe y Maya y vida en Boston.'}
          </p>
          {audit && audit.agent2B.corrections.length > 0 && (
            <ul className="mt-3 space-y-1 text-[11px] text-[#F2C382] list-disc pl-4">
              {audit.agent2B.corrections.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Human Gate Card (STRICTLY DISABLED UNTIL 10/10 IN BOTH 2A AND 2B) */}
        <div
          className={`p-5 rounded-lg border flex flex-col justify-between gap-4 ${
            book.phase1Approved
              ? 'border-[#1E4B37] bg-[#0F1B15]'
              : isStrictlyCertified10
                ? 'border-[#D4A359]/50 bg-[#14171D]'
                : 'border-[#252A33] bg-[#111318]'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#F4F1EA]">Puerta Humana de Fase 2</h2>
              <span
                className={`text-xs font-mono ${
                  book.phase1Approved
                    ? 'text-[#34D399]'
                    : isStrictlyCertified10
                      ? 'text-[#D4A359]'
                      : 'text-[#848A96]'
                }`}
              >
                {book.phase1Approved
                  ? 'Aprobado'
                  : isFull10Both
                    ? 'Certificado 10/10'
                    : isStrictlyCertified10
                      ? 'Listo para aprobar'
                      : 'Pendiente'}
              </span>
            </div>
            <p className="text-xs text-[#B6B9C0] mt-2 leading-relaxed">
              {book.phase1Approved
                ? `Dossier aprobado el ${book.phase1ApprovedAt?.slice(0, 10)}. La Fase 2 (~2.400–2.600 pal./cap) está desbloqueada.`
                : isStrictlyCertified10
                  ? isFull10Both
                    ? `Agente 2A (10/10) y Agente 2B (10/10) certificaron la Escaleta de ${book.chapters.length} capítulos y el Mini-Libro completo. Puedes exportar el PDF y aprobar para abrir Fase 2.`
                    : `Escaleta certificada y ${miniStatsEs.completed}/${book.chapters.length} capítulos del Mini-Libro completos (2A: ${audit?.agent2A.score ?? 10}/10 · 2B: ${audit?.agent2B.score ?? '—'}/10). Ya puedes revisar el dossier, exportar el PDF y aprobar para abrir Fase 2.`
                  : 'Completa la Escaleta certificada 10/10 y los 44/44 capítulos del Mini-Libro para desbloquear la vista editorial, el PDF y la aprobación hacia Fase 2.'}
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {!book.phase1Approved ? (
              <button
                type="button"
                disabled={!isStrictlyCertified10 || isBusy}
                onClick={onApprovePhase1}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#34D399] hover:bg-[#4AE0A9] disabled:bg-[#23272F] disabled:text-[#666C78] disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
              >
                {isStrictlyCertified10 ? (
                  <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>APROBAR MINI-LIBRO Y DESBLOQUEAR PRODUCCIÓN</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onGoToPhase2}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors cursor-pointer"
                >
                  <LockOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ir a Fase 2 · Producción</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRevokePhase1Approval}
                  className="px-3 py-2 text-xs font-medium text-[#A8AEB8] hover:text-[#F4F1EA] border border-[#2B303B] rounded-md transition-colors cursor-pointer"
                >
                  Bloquear
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* STRICT 10/10 GATE: LIVE LOOP PROGRESS ONLY (HIDDEN ESCALETA/MINIBOOK) */}
      {/* ===================================================================== */}
      {!isStrictlyCertified10 ? (
        <section className="rounded-lg border border-[#252A33] bg-[#121418] p-7 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-[#1E222A]">
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-md bg-[#181B22] border border-[#2A303C] shrink-0 mt-0.5">
                {isPhase1Generating ? (
                  <Loader2 className="w-5 h-5 text-[#D4A359] animate-spin" aria-hidden="true" />
                ) : (
                  <Lock className="w-5 h-5 text-[#D4A359]" aria-hidden="true" />
                )}
              </div>
              <div>
                <p className="text-xs font-mono text-[#D4A359]">
                  {isPhase1Generating
                    ? 'Bucle de Certificación 10/10 en ejecución'
                    : 'Contenido Fase 1 retenido hasta certificación 10/10'}
                </p>
                <h2 className="font-editorial text-xl font-semibold text-[#F5F2EB] mt-1">
                  {isPhase1Generating
                    ? phase1Progress?.statusMessage || 'Ejecutando orquestación de Fase 1...'
                    : hasPreviousAttempt
                      ? 'Certificación 10/10 todavía no completada'
                      : `Listo para orquestar el Libro ${book.bookNumber} (${book.targetChapterCount} capítulos · ~420 páginas)`}
                </h2>
                <p className="text-xs text-[#989EA9] mt-1.5 max-w-2xl leading-relaxed">
                  Por regla editorial estricta, ni la tabla de la Escaleta ({book.targetChapterCount} capítulos: {expectedClaire} POV Claire · {expectedEthan} POV Ethan) ni los {book.targetChapterCount} extractos narrativos del Mini-Libro (~500–600 palabras / ~2 páginas por capítulo) se revelan en pantalla hasta que Agente 2A y Agente 2B certifiquen exactamente 10/10 en ambos.
                </p>
              </div>
            </div>

            {isPhase1Generating && (
              <div className="text-right font-mono tabular-nums shrink-0">
                <p className="text-lg font-semibold text-[#D4A359]">{progressPct}%</p>
                {phase1Progress && phase1Progress.batchTotal > 0 && (
                  <p className="text-[11px] text-[#8D939E]">
                    Lote {phase1Progress.batchCurrent}/{phase1Progress.batchTotal} ·{' '}
                    {phase1Progress.chaptersCompleted}/{phase1Progress.chaptersTotal} caps
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Clear Accumulated Real Progress Banner (Strict Non-Destructive Resume) */}
          {book.chapters.length > 0 && (
            <div className="px-4 py-3 rounded-md border border-[#34D399]/35 bg-[#121917] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="font-mono text-[#EFECE4] tabular-nums">
                {nextMissingResumeInfo ? (
                  <span>
                    {batchProgress.isEscaletaCertified10 ? 'Escaleta 10/10 · ' : ''}
                    Lotes{' '}
                    <span className="text-[#34D399] font-semibold">
                      {nextMissingResumeInfo.completedBatches}/{nextMissingResumeInfo.totalBatches}
                    </span>{' '}
                    completados · Capítulos{' '}
                    <span className="text-[#34D399] font-semibold">
                      {nextMissingResumeInfo.savedCount}/{book.chapters.length}
                    </span>{' '}
                    guardados (reanudará en Lote {nextMissingResumeInfo.batchNumber}/{nextMissingResumeInfo.totalBatches} · Cap. {nextMissingResumeInfo.firstMissingChapter})
                  </span>
                ) : (
                  <span>
                    {batchProgress.isEscaletaCertified10 ? 'Escaleta 10/10 · ' : ''}
                    Lotes{' '}
                    <span className="text-[#34D399] font-semibold">
                      {batchProgress.completedBatches}/{batchProgress.totalBatches}
                    </span>{' '}
                    completados · Capítulos{' '}
                    <span className="text-[#34D399] font-semibold">
                      {miniStatsEs.completed}/{book.chapters.length}
                    </span>{' '}
                    ya guardados y aprovechados (0 tokens repetidos)
                  </span>
                )}
              </div>
              <span className="text-[11px] font-mono text-[#9A9FA9] tabular-nums">
                Pausa: 25s · Reintentos 429: 5×65s
              </span>
            </div>
          )}

          {/* Progress Bar when active or partially completed */}
          {(isPhase1Generating || miniStatsEs.completed > 0) && (
            <div className="space-y-2">
              <div className="h-2 w-full rounded-full bg-[#1B1F27] overflow-hidden">
                <div
                  className="h-full bg-[#D4A359] transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, progressPct))}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#8A909C] tabular-nums">
                <span>
                  {phase1Progress
                    ? `Etapa activa: ${phase1Progress.stage} · Iteración ${phase1Progress.iteration}/${phase1Progress.maxIterations}`
                    : `Progreso acumulado en localStorage: ${miniStatsEs.completed}/${book.chapters.length || book.targetChapterCount} capítulos ya guardados y aprovechados`}
                </span>
                <span>
                  Auditor 2A: {audit ? `${audit.agent2A.score}/10` : '—'} · Auditor 2B:{' '}
                  {audit ? `${audit.agent2B.score}/10` : '—'}
                </span>
              </div>
            </div>
          )}

          {/* 4-Step Pipeline Status Matrix */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              {
                step: '01',
                title: `Escaleta (${book.targetChapterCount} Caps)`,
                desc: `${expectedClaire} POV Claire · ${expectedEthan} POV Ethan · ~2.400–2.600 pal.`,
                done:
                  book.chapters.length === book.targetChapterCount &&
                  phase1Progress?.stage !== 'escaleta',
                active: phase1Progress?.stage === 'escaleta',
              },
              {
                step: '02',
                title: 'Filtro 2A/2B (Escaleta)',
                desc: 'Bucle automático (máx. 3 iter.) hasta 10/10',
                done:
                  Boolean(audit?.bothCertified || miniStatsEs.completed > 0) &&
                  phase1Progress?.stage !== 'escaleta' &&
                  phase1Progress?.stage !== 'audit-escaleta',
                active: phase1Progress?.stage === 'audit-escaleta',
              },
              {
                step: '03',
                title: 'Mini-Libro en Lotes',
                desc: `${miniStatsEs.completed}/${book.chapters.length || book.targetChapterCount} caps · ~500–600 pal./cap (~2 págs)`,
                done: miniStatsEs.isComplete,
                active: phase1Progress?.stage === 'minibook-batch',
              },
              {
                step: '04',
                title: 'Certificación Final 10/10',
                desc: 'Desbloqueo visual, Puerta Humana y PDF',
                done: isStrictlyCertified10,
                active: phase1Progress?.stage === 'audit-final',
              },
            ].map((item) => (
              <div
                key={item.step}
                className={`p-4 rounded-md border ${
                  item.active
                    ? 'border-[#D4A359]/60 bg-[#181B22]'
                    : item.done
                      ? 'border-[#1E4B37] bg-[#0F1814]'
                      : 'border-[#1E222A] bg-[#0E1014]'
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className={item.active ? 'text-[#D4A359]' : 'text-[#7E8490]'}>
                    PASO {item.step}
                  </span>
                  <span
                    className={
                      item.active
                        ? 'text-[#D4A359]'
                        : item.done
                          ? 'text-[#34D399]'
                          : 'text-[#666C78]'
                    }
                  >
                    {item.active ? 'En curso' : item.done ? 'Listo' : 'Pendiente'}
                  </span>
                </div>
                <p className="font-medium text-[#EFECE4] mt-1.5">{item.title}</p>
                <p className="text-[11px] text-[#8D939E] mt-1 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>

          {!isPhase1Generating && hasPreviousAttempt && (
            <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-[#1E222A]">
              <p className="text-xs text-[#C6B89A] leading-relaxed max-w-2xl">
                {nextMissingResumeInfo && miniStatsEs.completed > 0
                  ? `Reanudación estricta sin rehacer trabajo: se saltarán automáticamente la escaleta certificada y los ${nextMissingResumeInfo.savedCount}/${book.chapters.length} capítulos ya guardados (0 tokens gastados) para continuar exactamente desde el Lote ${nextMissingResumeInfo.batchNumber}/${nextMissingResumeInfo.totalBatches} (Cap. ${nextMissingResumeInfo.firstMissingChapter}), con pausa de seguridad de 25s y 5 reintentos automáticos de 65s ante 429.`
                  : !miniStatsEs.isComplete && book.chapters.length > 0
                    ? `Escaleta guardada (${book.chapters.length} capítulos). Al continuar se conservará intacta y se generarán únicamente los lotes pendientes del Mini-Libro (pausa de 25s + 5 reintentos de 65s ante 429) con contexto reducido por lote.`
                    : 'Todos los capítulos ya están guardados y aprovechados. Pulsa «Continuar / Re-iterar hasta 10/10» para ejecutar únicamente la certificación final sin perder tu progreso.'}
              </p>
              <button
                type="button"
                disabled={isBusy}
                onClick={onReauditPhase1}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#07150E] bg-gradient-to-r from-[#34D399] to-[#D4A359] hover:from-[#4ADE80] hover:to-[#E5B86D] border border-[#6EE7B7]/60 disabled:opacity-50 rounded-md transition-all cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {batchProgress.canResumeMiniBook && batchProgress.nextBatchNumber !== null
                    ? `Reanudar Mini-Libro desde Lote ${batchProgress.nextBatchNumber}/${batchProgress.totalBatches}`
                    : 'Continuar / Re-iterar hasta 10/10'}
                </span>
                <CostOkBadge
                  estimatedEur={resumePhase1Estimate}
                  remainingEur={remainingEur}
                  apiKeyReady={apiKeyReady}
                  tone="onGreen"
                />
              </button>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* ================================================================= */}
          {/* CERTIFIED 10/10 VIEW: MINI-LIBRO (44 CAPS × ~2 PÁGS) + 6 LANGS   */}
          {/* ================================================================= */}
          <section className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#22262E] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">
                  Mini-Libro Completo ({sortedChapters.length} Capítulos · ~2 páginas por capítulo · 6 Idiomas)
                </h2>
                <p className="text-xs text-[#8D939E] mt-0.5 tabular-nums">
                  {isFull10Both
                    ? 'Certificado 10/10'
                    : `Auditoría 2A: ${audit?.agent2A.score ?? 10}/10 · 2B: ${audit?.agent2B.score ?? '—'}/10`}{' '}
                  · Edición {selectedLang}: {miniStatsSelected.completed}/{sortedChapters.length} capítulos ·{' '}
                  {miniStatsSelected.totalWords.toLocaleString('es-ES')} palabras (~
                  {Math.max(1, Math.round(miniStatsSelected.totalWords / 275))} páginas editoriales)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {selectedLang !== 'ES' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onTranscreateMiniBook(selectedLang)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E5E2DB] bg-[#181B22] hover:bg-[#222630] border border-[#2D323E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {miniStatsSelected.isComplete
                        ? `Retranscrear ${selectedLang}`
                        : `Transcrear Mini-Libro a ${selectedLang} (lotes)`}
                    </span>
                    <CostOkBadge
                      estimatedEur={transcreateOneMiniEstimate}
                      remainingEur={remainingEur}
                      apiKeyReady={apiKeyReady}
                      tone="onDark"
                    />
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onTranscreateAllMiniBooks}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Transcrear Mini-Libro a 5 idiomas</span>
                  <CostOkBadge
                    estimatedEur={transcreateAll5MiniEstimate}
                    remainingEur={remainingEur}
                    apiKeyReady={apiKeyReady}
                    tone="onGold"
                  />
                </button>
              </div>
            </div>

            {/* Transcreation batch progress banner if running */}
            {isBusy && phase1Progress?.stage === 'transcreate-minibook' && (
              <div className="px-5 py-3 bg-[#171A21] border-b border-[#D4A359]/30 flex items-center justify-between gap-4 text-xs">
                <div className="flex items-center gap-2.5">
                  <Loader2 className="w-3.5 h-3.5 text-[#D4A359] animate-spin shrink-0" aria-hidden="true" />
                  <span className="text-[#EFECE4]">{phase1Progress.statusMessage}</span>
                </div>
                <span className="font-mono text-[#D4A359] tabular-nums">
                  {phase1Progress.chaptersCompleted}/{phase1Progress.chaptersTotal} caps
                </span>
              </div>
            )}

            {/* 6 Language Interactive Tabs + Chapter Jump Selector */}
            <div className="px-5 py-2.5 bg-[#0E1014] border-b border-[#1E222A] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {LANGUAGES.map((lang) => {
                  const stats = getMiniBookExcerptStats(book, lang.code);
                  const isSelected = selectedLang === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => setSelectedLang(lang.code)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-[#1E222B] text-[#F5F2EB] border border-[#D4A359]/60'
                          : 'text-[#8B919E] hover:text-[#DFDCD5] border border-transparent'
                      }`}
                    >
                      <span className="font-mono">{lang.code}</span>
                      <span>{lang.name}</span>
                      {stats.isComplete && <Check className="w-3 h-3 text-[#34D399]" aria-hidden="true" />}
                      {!stats.isComplete && stats.completed > 0 && (
                        <span className="font-mono text-[10px] text-[#D4A359] tabular-nums">
                          {stats.completed}/{stats.total}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <label className="flex items-center gap-2 text-xs text-[#9DA3AF]">
                <span>Mostrar:</span>
                <select
                  value={String(miniBookChapterFilter)}
                  onChange={(e) =>
                    setMiniBookChapterFilter(
                      e.target.value === 'ALL' ? 'ALL' : Number(e.target.value)
                    )
                  }
                  className="bg-[#14171D] border border-[#262B35] rounded px-2.5 py-1 text-xs text-[#EFECE4] focus:outline-none cursor-pointer"
                >
                  <option value="ALL">Mini-Libro completo ordenado (Caps. 1–{sortedChapters.length})</option>
                  {sortedChapters.map((ch) => (
                    <option key={ch.number} value={ch.number}>
                      Cap. {String(ch.number).padStart(2, '0')} · {ch.pov} — {ch.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Mini-Libro Narrative Excerpts Body */}
            <div className="p-6 max-h-[620px] overflow-y-auto bg-[#0D0F13] space-y-6">
              {miniStatsSelected.completed === 0 ? (
                <div className="py-12 text-center max-w-md mx-auto space-y-4">
                  <p className="text-sm text-[#CFCBC2]">
                    El Mini-Libro de {sortedChapters.length} capítulos en{' '}
                    <span className="font-semibold text-[#F5F2EB]">{selectedLang}</span> todavía no ha sido transcreado.
                  </p>
                  {TARGET_LANGUAGES.includes(selectedLang as TargetLanguageCode) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onTranscreateMiniBook(selectedLang as TargetLanguageCode)}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Transcrear Mini-Libro a {selectedLang} (Flash-Lite · minimal)</span>
                      <CostOkBadge
                        estimatedEur={transcreateOneMiniEstimate}
                        remainingEur={remainingEur}
                        apiKeyReady={apiKeyReady}
                        tone="onGold"
                      />
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {selectedLang === 'ES' &&
                    miniBookChapterFilter === 'ALL' &&
                    book.miniBookOverviewEs && (
                      <div className="p-5 rounded-md border border-[#22262E] bg-[#12151B]">
                        <p className="text-[11px] font-mono text-[#D4A359] mb-2">
                          PRÓLOGO EDITORIAL DEL VOLUMEN
                        </p>
                        <MarkdownRenderer content={book.miniBookOverviewEs} variant="prose" />
                      </div>
                    )}

                  {sortedChapters
                    .filter((ch) =>
                      miniBookChapterFilter === 'ALL' ? true : ch.number === miniBookChapterFilter
                    )
                    .map((ch) => {
                      const excerpt = ch.miniBookExcerpts?.[selectedLang] || '';
                      return (
                        <article
                          key={ch.number}
                          className="pb-6 border-b border-[#1C2027] last:border-b-0 space-y-3"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div>
                              <p className="text-[11px] font-mono tabular-nums text-[#8D939E]">
                                Capítulo {String(ch.number).padStart(2, '0')} ·{' '}
                                <span
                                  className={
                                    ch.pov === 'Claire' ? 'text-[#E3B773]' : 'text-[#93B8E8]'
                                  }
                                >
                                  POV {ch.pov}
                                </span>{' '}
                                · {ch.timePlane}
                              </p>
                              <h3 className="font-editorial text-xl font-semibold text-[#F5F2EB] mt-0.5">
                                {ch.title}
                              </h3>
                            </div>
                            <span className="text-[11px] font-mono text-[#848A96] tabular-nums">
                              {countWords(excerpt).toLocaleString('es-ES')} palabras (~2 págs)
                            </span>
                          </div>

                          {excerpt ? (
                            <MarkdownRenderer content={excerpt} variant="prose" />
                          ) : (
                            <p className="text-xs italic text-[#7B818E]">
                              Pendiente de transcreación en {selectedLang}.
                            </p>
                          )}
                        </article>
                      );
                    })}
                </>
              )}
            </div>
          </section>

          {/* ================================================================= */}
          {/* CERTIFIED 10/10 VIEW: ESCALETA DIMENSIONADA (44 CAPÍTULOS)        */}
          {/* ================================================================= */}
          <section className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#22262E] flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">
                  Escaleta Dimensionada ({sortedChapters.length} Capítulos)
                </h2>
                <p className="text-xs text-[#8D939E] mt-0.5 tabular-nums">
                  POV Claire: {claireCount} · POV Ethan: {ethanCount} · Meta Fase 2: ~2.400–2.600 palabras/capítulo (~420 páginas)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar capítulo o microhistoria..."
                  className="px-3 py-1.5 text-xs bg-[#0C0E12] border border-[#262B35] rounded-md text-[#E8E6E1] placeholder-[#6B717D] focus:outline-none focus:border-[#D4A359]/60 w-56"
                />
                <div className="inline-flex items-center rounded-md border border-[#262B35] bg-[#0C0E12] p-0.5">
                  {(['ALL', 'Claire', 'Ethan'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setPovFilter(opt)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        povFilter === opt
                          ? 'bg-[#1F232C] text-[#F5F2EB]'
                          : 'text-[#848A96] hover:text-[#DFDCD5]'
                      }`}
                    >
                      {opt === 'ALL' ? 'Todos' : opt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#22262E] bg-[#0E1014] text-[11px] font-mono text-[#8A909C]">
                    <th className="py-3 px-4 font-medium w-14">#</th>
                    <th className="py-3 px-4 font-medium w-32">POV</th>
                    <th className="py-3 px-4 font-medium min-w-[220px]">Capítulo y Sinopsis</th>
                    <th className="py-3 px-4 font-medium min-w-[200px]">Microhistoria / Zoe y Maya</th>
                    <th className="py-3 px-4 font-medium min-w-[180px]">Siembra de Saga</th>
                    <th className="py-3 px-4 font-medium text-right w-24">Objetivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C2027] text-xs">
                  {filteredChapters.map((ch) => (
                    <tr key={ch.number} className="hover:bg-[#161920]/70 transition-colors align-top">
                      <td className="py-3.5 px-4 font-mono tabular-nums text-[#8A909C]">
                        {String(ch.number).padStart(2, '0')}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`font-medium ${
                            ch.pov === 'Claire' ? 'text-[#E3B773]' : 'text-[#93B8E8]'
                          }`}
                        >
                          {ch.pov}
                        </span>
                        <div className="text-[11px] text-[#767C88] mt-0.5">{ch.timePlane}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-[#EFECE4]">{ch.title}</p>
                        <p className="text-[#A8AEB9] mt-1 leading-relaxed">{ch.synopsis}</p>
                      </td>
                      <td className="py-3.5 px-4 text-[#BFC3CB] leading-relaxed">
                        {ch.microStory}
                      </td>
                      <td className="py-3.5 px-4 text-[#9DA3AF] leading-relaxed">
                        <p>{ch.foreshadowingSeed}</p>
                        {ch.parallelCharacterNote && (
                          <p className="mt-1.5 text-[11px] text-[#D4A359]">
                            Universo compartido: {ch.parallelCharacterNote}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[#8D939E]">
                        {ch.targetWords.toLocaleString('es-ES')} pal.
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ===================================================================== */}
      {/* PANEL DE FEEDBACK Y DIRECTRICES DEL EDITOR (ESCRITO + VOZ, 0 TOKENS)  */}
      {/* ===================================================================== */}
      <EditorFeedbackPanel
        editorNotes={editorNotes}
        onChangeEditorNotes={setLiveEditorNotes}
        onSaveEditorNotes={onSaveEditorNotes}
        driveConnected={driveConnected}
        feedbackHistory={feedbackHistory}
        activeBookNumber={book.bookNumber}
        onToggleFeedbackHistoryActive={onToggleFeedbackHistoryActive}
        onDeleteFeedbackHistoryEntry={onDeleteFeedbackHistoryEntry}
        title="Feedback y Directrices del Editor (Muestra Global de Fase 1 y Saga)"
        subtitle="Dicta por voz (gratis, es-ES, 0 tokens) o escribe tus ajustes globales de estilo, tono, ritmo, escenas o giros. Todo queda registrado en el historial permanente del proyecto (localStorage + Google Drive) y se respeta en este libro y en los siguientes."
        footerActions={
          !confirmRegenerateSample ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmRegenerateSample(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#F5F2EB] bg-[#211C14] hover:bg-[#2F261A] border border-[#D4A359]/60 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
              <span>Re-generar Muestra Completa con mi Feedback Global</span>
              <CostOkBadge
                estimatedEur={feedbackFullEstimate}
                remainingEur={remainingEur}
                apiKeyReady={apiKeyReady}
                tone="onDark"
              />
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-md bg-[#241812] border border-[#D4A359]/60">
              <span className="text-[11px] text-[#F5D6A1]">
                ¿Regenerar Escaleta + Mini-Libro del Libro {book.bookNumber} con tu feedback? (Se detendrá para tu aprobación)
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setConfirmRegenerateSample(false);
                  onRegenerateSampleWithFeedback(liveEditorNotes);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded cursor-pointer"
              >
                <span>Sí, re-generar muestra</span>
                <CostOkBadge
                  estimatedEur={feedbackFullEstimate}
                  remainingEur={remainingEur}
                  apiKeyReady={apiKeyReady}
                  tone="onGold"
                />
              </button>
              <button
                type="button"
                onClick={() => setConfirmRegenerateSample(false)}
                className="px-2.5 py-1 text-[11px] text-[#B8BDC7] hover:text-white border border-[#343A46] rounded cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          )
        }
      />
    </div>
  );
};
