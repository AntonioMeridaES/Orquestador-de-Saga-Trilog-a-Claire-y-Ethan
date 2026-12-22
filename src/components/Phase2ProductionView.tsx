import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  FileDown,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  Scale,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { LANGUAGES, TARGET_LANGUAGES } from '../data/defaultBible';
import { isCertified } from '../services/chapterPipeline';
import { hasCurrentEditorialChecks, isUnusableReview } from '../services/editorialControls';
import { modelPauseSeconds } from '../services/freeQuota';
import { parseLiteralFeedback } from '../services/literalEdits';
import type {
  BookState,
  EditorFeedbackRecord,
  LanguageCode,
  TargetLanguageCode,
} from '../types/saga';
import { isUsingPaidFallback, type FreeQuotaSnapshot } from '../services/freeQuota';
import { calculateUsageCostEur, estimateActionCostEur, formatEur } from '../utils/costEstimator';
import { exportPhase2ChapterDocx } from '../utils/docxExport';
import { exportPhase2ChapterPdf } from '../utils/pdfExport';
import { getBookValidationStats } from '../utils/storage';
import { runDualExport } from '../utils/typography';
import { CostOkBadge } from './CostOkBadge';
import { EditorFeedbackPanel } from './EditorFeedbackPanel';
import { MarkdownRenderer } from './MarkdownRenderer';

interface Phase2ProductionViewProps {
  book: BookState;
  isBusy: boolean;
  editorNotes: string;
  feedbackHistory?: EditorFeedbackRecord[];
  driveConnected?: boolean;
  bibleChars?: number;
  remainingEur: number;
  apiKeyReady: boolean;
  quotaSnapshot?: FreeQuotaSnapshot | null;
  quotaPanel?: React.ReactNode;
  globalContinuityPanel?: React.ReactNode;
  selectedChapterNumber: number;
  maxChapterRounds: 1 | 2;
  onChangeMaxChapterRounds: (rounds: 1 | 2) => void;
  onSelectChapterNumber: (chapterNumber: number) => void;
  onGoToPhase1: () => void;
  onGoToPhase3: () => void;
  onSaveEditorNotes: (notes: string) => void;
  onSaveChapterFeedback: (chapterNumber: number, feedback: string) => void;
  onToggleFeedbackHistoryActive?: (recordId: string) => void;
  onDeleteFeedbackHistoryEntry?: (recordId: string) => void;
  /** Strict 1-by-1 production: certifies 2A/2B + drafts ES (~2,400-2,600 words) and STOPS for human review */
  onProduceSingleChapter: (
    chapterNumber: number,
    chapterFeedbackOverride?: string,
    editorNotesOverride?: string
  ) => void;
  /** Rewrites ONLY Chapter N applying global editorNotes + chapterFeedback, then STOPS for human review */
  onRegenerateChapterWithFeedback: (
    chapterNumber: number,
    chapterFeedback: string,
    editorNotesOverride?: string
  ) => void;
  /** Marks Chapter N as human-validated, saves to localStorage + Drive, and advances to Chapter N+1 (optionally generating it) */
  onValidateChapterAndNext: (chapterNumber: number, autoGenerateNext?: boolean) => void;
  onCertifyChapterOutline: (chapterNumber: number) => void;
  onDraftChapterEs: (chapterNumber: number, criticNotes?: string) => void;
  onTranscreateChapter: (
    chapterNumber: number,
    lang: TargetLanguageCode,
    criticNotes?: string
  ) => void;
  onTranscreateChapterAll5: (chapterNumber: number) => void;
  onRunCriticQA: (chapterNumber: number, lang: LanguageCode) => void;
  onReviewGlobalDocuments: (through: number) => void;
  onUpdateChapterText: (chapterNumber: number, lang: LanguageCode, newText: string) => void;
  onSaveProjectAfterExport?: () => Promise<void> | void;
}

export const Phase2ProductionView: React.FC<Phase2ProductionViewProps> = ({
  book,
  isBusy,
  editorNotes,
  feedbackHistory = [],
  driveConnected = false,
  bibleChars,
  remainingEur,
  apiKeyReady,
  quotaSnapshot,
  quotaPanel,
  globalContinuityPanel,
  selectedChapterNumber,
  maxChapterRounds,
  onChangeMaxChapterRounds,
  onSelectChapterNumber,
  onGoToPhase1,
  onGoToPhase3,
  onSaveEditorNotes,
  onSaveChapterFeedback,
  onToggleFeedbackHistoryActive,
  onDeleteFeedbackHistoryEntry,
  onProduceSingleChapter,
  onRegenerateChapterWithFeedback,
  onValidateChapterAndNext,
  onCertifyChapterOutline,
  onDraftChapterEs,
  onTranscreateChapter,
  onTranscreateChapterAll5,
  onRunCriticQA,
  onReviewGlobalDocuments,
  onUpdateChapterText,
  onSaveProjectAfterExport,
}) => {
  const [selectedLang, setSelectedLang] = useState<LanguageCode>('ES');
  const [textViewMode, setTextViewMode] = useState<'read' | 'edit'>('read');
  const [localChapterFeedback, setLocalChapterFeedback] = useState('');
  const [liveEditorNotes, setLiveEditorNotes] = useState(editorNotes);
  const [lockedClickHint, setLockedClickHint] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [isExportingChapter, setIsExportingChapter] = useState(false);

  useEffect(() => {
    setLiveEditorNotes(editorNotes);
  }, [editorNotes]);

  const validationStats = useMemo(() => getBookValidationStats(book), [book]);

  const sortedChapters = useMemo(
    () => [...book.chapters].sort((a, b) => a.number - b.number),
    [book.chapters]
  );

  const selectedChapter = useMemo(() => {
    return (
      sortedChapters.find((c) => c.number === selectedChapterNumber) ||
      sortedChapters.find((c) => c.number === validationStats.nextUnlockedChapter) ||
      sortedChapters[0] ||
      null
    );
  }, [sortedChapters, selectedChapterNumber, validationStats.nextUnlockedChapter]);

  useEffect(() => {
    setLocalChapterFeedback(selectedChapter?.chapterFeedback || '');
    setLockedClickHint(null);
    setPdfNotice(null);
  }, [selectedChapter?.number, selectedChapter?.chapterFeedback, selectedChapter?.versions?.ES?.updatedAt]);

  const phase2Estimates = useMemo(() => {
    const ctx = { bibleChars };
    return {
      draftChapter: estimateActionCostEur('phase2-draft-chapter', ctx),
      auditOutline: estimateActionCostEur('phase2-audit-outline', ctx),
      regenerateFeedback: estimateActionCostEur('phase2-regenerate-feedback', ctx),
      transcreateOne: estimateActionCostEur('phase2-transcreate-one', ctx),
      transcreateAll5: estimateActionCostEur('phase2-transcreate-all5', ctx),
      criticQa: estimateActionCostEur('phase2-critic-qa', ctx),
    };
  }, [bibleChars]);

  const paidDraftRound = isUsingPaidFallback(quotaSnapshot, { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 2 });
  const paidAuditOutline = isUsingPaidFallback(quotaSnapshot, { 'gemini-4-hydrogen': 1, 'gemini-3.1-flash-lite': 1 });
  const paidReviewOnly = isUsingPaidFallback(quotaSnapshot, { 'gemini-3.1-flash-lite': 2 });
  const paidTranscreateAll5 = isUsingPaidFallback(quotaSnapshot, { 'gemini-3.1-flash-lite': 5 });

  // Strict Human Gate Lock from Phase 1
  if (!book.phase1Approved) {
    return (
      <div className="glass-card py-16 px-6 rounded-[24px] border border-white/80 text-center max-w-xl mx-auto my-8 space-y-4">
        <Lock className="w-7 h-7 text-[#0ea5e9] mx-auto" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-[#0f172a]">
          Fase 2 bloqueada por Puerta Humana
        </h1>
        <p className="text-sm text-[#475569] leading-relaxed">
          Para iniciar la redacción estricta capítulo a capítulo del{' '}
          <span className="text-[#0f172a] font-semibold">Libro {book.bookNumber}</span>, primero debes completar y aprobar el Mini-Libro en Fase 1.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={onGoToPhase1}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 rounded-full transition-all cursor-pointer shadow-sm"
          >
            <span>Volver a Fase 1 · Escaleta</span>
          </button>
        </div>
      </div>
    );
  }

  if (!selectedChapter) {
    return (
      <div className="glass-card p-8 rounded-[24px] border border-white/80 text-center">
        <p className="text-sm text-[#475569]">
          No hay capítulos en la escaleta de este volumen. Regresa a Fase 1 para generar la escaleta.
        </p>
      </div>
    );
  }

  const isChapterUnlocked = selectedChapter.number <= validationStats.nextUnlockedChapter;
  const outlineCertified = Boolean(selectedChapter.outlineAudit?.bothCertified);
  const esVersion = selectedChapter.versions.ES;
  const production = selectedChapter.productionRun;
  const unusableReview = Boolean(production && [production.reviewerA, production.reviewerB].some(isUnusableReview));
  const canValidate = selectedChapter.humanValidated || (production?.status === 'certified' &&
    hasCurrentEditorialChecks(production.reviewerA) && hasCurrentEditorialChecks(production.reviewerB) &&
    isCertified(production.reviewerA) && isCertified(production.reviewerB) && production.text === esVersion?.text);
  const measuredCalls = production?.calls.filter(call => call.usage) || [];
  const runTokens = measuredCalls.reduce((sum, call) => sum + (call.usage?.totalTokens || 0), 0);
  const runCost = measuredCalls.reduce((sum, call) => sum + calculateUsageCostEur(call.usage), 0);
  let literalFeedbackDetected = false;
  let literalFeedbackNotice = 'Para un cambio literal: Sustituye «texto exacto» por «texto nuevo». Mantén el resto exactamente igual. Se aplica localmente y después lo revisan 2A y 2B.';
  try {
    literalFeedbackDetected = Boolean(esVersion && parseLiteralFeedback(localChapterFeedback));
    if (literalFeedbackDetected) literalFeedbackNotice = 'Sustitución literal detectada: 0 llamadas al escritor. Se verificará que el resto del capítulo siga intacto y después se harán las dos revisiones completas.';
  } catch (error) {
    literalFeedbackNotice = error instanceof Error ? error.message : 'Comprueba el formato de la sustitución.';
  }
  const activeVersion = selectedChapter.versions[selectedLang];
  const activeQA = activeVersion?.qaReport;
  const isLastChapter = selectedChapter.number === sortedChapters.length;
  const nextHasDraft = Boolean(sortedChapters.find(ch => ch.number === selectedChapter.number + 1)?.versions.ES?.text?.trim());

  const totalWordsEs = sortedChapters.reduce((sum, c) => sum + (c.versions.ES?.wordCount || 0), 0);

  const handleExportChapterPdf = async () => {
    if (!activeVersion || isExportingChapter) return;
    setIsExportingChapter(true);
    try {
      await runDualExport(
        () => exportPhase2ChapterPdf(book, selectedChapter, selectedLang),
        () => exportPhase2ChapterDocx(book, selectedChapter, selectedLang)
      );
      await onSaveProjectAfterExport?.();
      setPdfNotice(
        `Capítulo ${selectedChapter.number} (${selectedLang}) descargado en PDF Unicode (« » y — intactos) + Word .docx y proyecto guardado y sincronizado (${activeVersion.wordCount.toLocaleString('es-ES')} palabras).`
      );
    } catch (err) {
      setPdfNotice(
        err instanceof Error ? err.message : 'No se pudieron generar el PDF y Word del capítulo.'
      );
    } finally {
      setIsExportingChapter(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Phase 2 Summary Header — Strict 1-by-1 Chapter Validation Workflow */}
      <div className="glass-card p-5 rounded-[24px] border border-white/80 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono font-semibold text-[#10b981]">
            Fase 2 · Producción Estricta Capítulo a Capítulo · Libro {book.bookNumber}
          </p>
          <h1 className="text-2xl font-bold text-[#0f172a] mt-1">
            {book.title}
          </h1>
          <p className="text-xs font-mono text-[#64748b] mt-1.5 tabular-nums">
            Validados por el Editor: {validationStats.validated}/{sortedChapters.length} · Redactados ES: {validationStats.draftedEs}/{sortedChapters.length} · Volumen ES: {totalWordsEs.toLocaleString('es-ES')} palabras
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {validationStats.allValidated ? (
            <button
              type="button"
              onClick={onGoToPhase3}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#10b981] hover:bg-[#059669] rounded-full transition-colors whitespace-nowrap cursor-pointer shadow-sm"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Ir a Fase 3 · Ensamblaje Final</span>
            </button>
          ) : (
            <div className="px-4 py-2 rounded-full border border-white/80 bg-white/75 text-xs font-mono font-medium text-[#0ea5e9] tabular-nums">
              Capítulo activo en cola: Cap. {validationStats.nextUnlockedChapter}/{sortedChapters.length} (validación obligatoria 1 a 1)
            </div>
          )}
        </div>
      </div>

      {quotaPanel}

      {lockedClickHint && (
        <div className="px-4 py-2.5 rounded-[14px] bg-[#f59e0b]/12 border border-[#f59e0b]/35 text-xs text-[#92400e] flex items-center justify-between gap-3">
          <span>{lockedClickHint}</span>
          <button
            type="button"
            onClick={() => setLockedClickHint(null)}
            className="underline text-[11px] shrink-0 cursor-pointer font-semibold"
          >
            Entendido
          </button>
        </div>
      )}

      {/* Centered Compact Horizontal Chapter Bar (Strict Sequential Unlock) */}
      <div className="glass-card px-5 py-3.5 rounded-[24px] border border-white/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <button
            type="button"
            disabled={selectedChapter.number <= 1}
            onClick={() => {
              setLockedClickHint(null);
              onSelectChapterNumber(Math.max(1, selectedChapter.number - 1));
            }}
            className="px-3 py-1.5 rounded-full text-xs font-semibold text-[#0f172a] bg-white/80 hover:bg-white border border-slate-200/80 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            ← Anterior
          </button>

          <select
            aria-label="Seleccionar capítulo"
            value={selectedChapter.number}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (num > validationStats.nextUnlockedChapter) {
                setLockedClickHint(
                  `Modo estricto 1 a 1: primero debes revisar y validar el Capítulo ${validationStats.nextUnlockedChapter} para desbloquear el Capítulo ${num}.`
                );
                return;
              }
              setLockedClickHint(null);
              onSelectChapterNumber(num);
            }}
            className="flex-1 min-w-[240px] max-w-[520px] px-3.5 py-2 rounded-full text-xs font-semibold text-[#0f172a] bg-white/88 border border-slate-300/75 focus:outline-none focus:border-[#0ea5e9] cursor-pointer"
          >
            {sortedChapters.map((ch) => {
              const unlocked = ch.number <= validationStats.nextUnlockedChapter;
              const isValidated = Boolean(ch.humanValidated);
              const hasEs = Boolean(ch.versions.ES?.text?.trim());
              const statusLabel = isValidated
                ? 'Validado ✓'
                : hasEs
                  ? 'En revisión'
                  : unlocked
                    ? 'Disponible'
                    : 'Bloqueado 🔒';
              return (
                <option key={ch.number} value={ch.number} disabled={!unlocked}>
                  {String(ch.number).padStart(2, '0')} · {ch.pov} — {ch.title} ({statusLabel})
                </option>
              );
            })}
          </select>

          <button
            type="button"
            disabled={
              selectedChapter.number >= sortedChapters.length ||
              selectedChapter.number >= validationStats.nextUnlockedChapter
            }
            onClick={() => {
              const nextNum = Math.min(sortedChapters.length, selectedChapter.number + 1);
              setLockedClickHint(null);
              onSelectChapterNumber(nextNum);
            }}
            className="px-3 py-1.5 rounded-full text-xs font-semibold text-[#0f172a] bg-white/80 hover:bg-white border border-slate-200/80 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            Siguiente →
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-[#64748b] tabular-nums shrink-0">
          <span className="px-3 py-1 rounded-full bg-white/75 border border-white/80 font-semibold text-[#0f172a]">
            Cap. {selectedChapter.number}/{sortedChapters.length}
          </span>
          <span>{validationStats.validated}/{sortedChapters.length} validados</span>
        </div>
      </div>

      {/* Unified Centered Chapter Production Desk — Explicit IPO Architecture (1. INPUT · 2. PROCESS · 3. OUTPUT) */}
      <div className="space-y-6">
        <div className="space-y-6">
          {/* ================================================================= */}
          {/* 1. INPUT: CHAPTER CONTEXT, OUTLINE & EDITOR FEEDBACK             */}
          {/* ================================================================= */}
          <section className="glass-card p-5 rounded-[24px] border border-white/80 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#0ea5e9]/12 border border-[#0ea5e9]/30 text-[10px] font-mono font-semibold tracking-wider uppercase text-[#0284c7]">
                1. INPUT · Canon, Esbozo y Directrices
              </span>
              {selectedChapter.humanValidated && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#10b981]/15 border border-[#10b981]/35 text-[#047857] text-[11px] font-mono font-semibold">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  Validado
                </span>
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#64748b] tabular-nums">
                <span>
                  Capítulo {selectedChapter.number} de {sortedChapters.length} · POV exclusivo:{' '}
                  <span
                    className={`font-semibold ${
                      selectedChapter.pov === 'Claire' ? 'text-[#8b5cf6]' : 'text-[#0ea5e9]'
                    }`}
                  >
                    {selectedChapter.pov}
                  </span>{' '}
                  · {selectedChapter.timePlane} · Meta {selectedChapter.targetWords} palabras
                </span>
              </div>
              <h2 className="text-xl font-bold text-[#0f172a] mt-1">
                {selectedChapter.title}
              </h2>
              <p className="text-xs text-[#475569] mt-2 leading-relaxed">
                {selectedChapter.synopsis}
              </p>
              <p className="text-xs text-[#64748b] mt-1.5">
                <span className="font-semibold text-[#0ea5e9]">Microhistoria:</span> {selectedChapter.microStory}{' '}
                · <span className="font-semibold text-[#8b5cf6]">Siembra:</span> {selectedChapter.foreshadowingSeed}
              </p>
            </div>

            {selectedChapter.detailedOutline && (
              <details className="group rounded-[14px] bg-white/65 border border-white/80">
                <summary className="px-4 py-2.5 text-xs font-semibold text-[#0f172a] hover:text-[#0ea5e9] cursor-pointer select-none flex items-center justify-between">
                  <span>Ver esbozo escénico detallado (Agente 1)</span>
                  <span className="font-mono text-[11px] text-[#64748b]">
                    {outlineCertified ? 'Certificado 10/10' : 'Borrador'}
                  </span>
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-slate-200/70">
                  <MarkdownRenderer content={selectedChapter.detailedOutline} variant="compact" />
                </div>
              </details>
            )}
          </section>

          {/* ================================================================= */}
          {/* 2. PROCESS: SINGLE PRIMARY CTA + SECONDARY ACTIONS + QA           */}
          {/* ================================================================= */}
          {(() => {
            const isDraftOrResumePrimary =
              !esVersion ||
              literalFeedbackDetected ||
              Boolean(production && ['running', 'interrupted'].includes(production.status)) ||
              Boolean(production?.status === 'pending' && !production.error);
            const isValidatePrimary = !isDraftOrResumePrimary && canValidate && !selectedChapter.humanValidated;

            return (
              <section className="glass-card p-5 rounded-[24px] border border-white/80 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#8b5cf6]/12 border border-[#8b5cf6]/30 text-[10px] font-mono font-semibold tracking-wider uppercase text-[#7c3aed]">
                      2. PROCESS · Orquestación, Auditoría y Validación
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono">
                      <span className={`px-2.5 py-0.5 rounded-full border ${esVersion ? 'bg-[#10b981]/12 border-[#10b981]/35 text-[#047857]' : 'bg-[#0ea5e9]/12 border-[#0ea5e9]/35 text-[#0284c7] font-semibold'}`}>
                        1. Redactar
                      </span>
                      <span className="text-[#94a3b8]">→</span>
                      <span className={`px-2.5 py-0.5 rounded-full border ${canValidate ? 'bg-[#10b981]/12 border-[#10b981]/35 text-[#047857]' : esVersion ? 'bg-[#8b5cf6]/12 border-[#8b5cf6]/35 text-[#7c3aed] font-semibold' : 'bg-white/60 border-slate-200 text-[#64748b]'}`}>
                        2. Revisar 2A+2B
                      </span>
                      <span className="text-[#94a3b8]">→</span>
                      <span className={`px-2.5 py-0.5 rounded-full border ${selectedChapter.humanValidated ? 'bg-[#10b981]/12 border-[#10b981]/35 text-[#047857]' : canValidate ? 'bg-[#10b981]/15 border-[#10b981]/45 text-[#047857] font-semibold' : 'bg-white/60 border-slate-200 text-[#64748b]'}`}>
                        3. Validar 10/10
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-[#64748b]">
                    Pausa por modelo: escritor {modelPauseSeconds('gemini-4-hydrogen')}s · revisores{' '}
                    {modelPauseSeconds('gemini-3.1-flash-lite')}s
                  </span>
                </div>

                {/* Primary CTA + Rounds Control */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {isDraftOrResumePrimary ? (
                      <button
                        type="button"
                        disabled={isBusy || !isChapterUnlocked}
                        onClick={() =>
                          onProduceSingleChapter(
                            selectedChapter.number,
                            localChapterFeedback,
                            liveEditorNotes
                          )
                        }
                        className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold disabled:opacity-50 rounded-full transition-all whitespace-nowrap cursor-pointer shadow-sm ${
                          (literalFeedbackDetected ? paidReviewOnly : paidDraftRound)
                            ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border border-[#ef4444]'
                            : 'text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {production && ['running', 'interrupted'].includes(production.status)
                            ? `Reanudar Cap. ${selectedChapter.number}`
                            : literalFeedbackDetected
                              ? `Aplicar cambio literal + revisar 2A/2B`
                              : production?.status === 'pending' && !production.error
                                ? `Continuar revisión/corrección · Cap. ${selectedChapter.number}`
                                : `Redactar Cap. ${selectedChapter.number} + revisar 2A/2B`}
                          {(literalFeedbackDetected ? paidReviewOnly : paidDraftRound) &&
                            ` (Pago ~${formatEur(literalFeedbackDetected ? phase2Estimates.criticQa * 2 : phase2Estimates.draftChapter)}/ronda)`}
                        </span>
                        <CostOkBadge
                          estimatedEur={phase2Estimates.draftChapter}
                          remainingEur={remainingEur}
                          apiKeyReady={apiKeyReady}
                          tone="onGold"
                        />
                      </button>
                    ) : isValidatePrimary ? (
                      <button
                        type="button"
                        disabled={isBusy || !isChapterUnlocked || !esVersion || !canValidate}
                        onClick={() => onValidateChapterAndNext(selectedChapter.number, true)}
                        title={
                          isLastChapter
                            ? `Validar Capítulo Final ${selectedChapter.number} y desbloquear Fase 3`
                            : nextHasDraft
                              ? `Validar y abrir el borrador existente del Capítulo ${selectedChapter.number + 1}, sin generar (0 tokens)`
                              : `Validar Capítulo ${selectedChapter.number}, guardar en Drive y generar Capítulo ${selectedChapter.number + 1}`
                        }
                        className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-full transition-colors whitespace-nowrap cursor-pointer shadow-sm ${
                          !isLastChapter && !nextHasDraft && paidDraftRound
                            ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border border-[#ef4444]'
                            : 'text-white bg-[#10b981] hover:bg-[#059669]'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          {isLastChapter
                            ? `Validar Capítulo ${selectedChapter.number} y Desbloquear Fase 3`
                            : nextHasDraft
                              ? `Validar y abrir Cap. ${selectedChapter.number + 1} · 0 tokens`
                              : `Validar Capítulo ${selectedChapter.number} y Generar Siguiente`}
                          {!isLastChapter &&
                            !nextHasDraft &&
                            paidDraftRound &&
                            ` (Pago ~${formatEur(phase2Estimates.draftChapter)}/ronda)`}
                        </span>
                        {!isLastChapter && !nextHasDraft && (
                          <CostOkBadge
                            estimatedEur={phase2Estimates.draftChapter}
                            remainingEur={remainingEur}
                            apiKeyReady={apiKeyReady}
                            tone="onGreen"
                          />
                        )}
                        {!isLastChapter && <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy || !isChapterUnlocked || !esVersion}
                        onClick={() =>
                          onRegenerateChapterWithFeedback(
                            selectedChapter.number,
                            localChapterFeedback,
                            liveEditorNotes
                          )
                        }
                        className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-full transition-all whitespace-nowrap cursor-pointer disabled:opacity-40 shadow-sm ${
                          paidDraftRound
                            ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border border-[#ef4444]'
                            : 'text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105'
                        }`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          Re-generar Capítulo {selectedChapter.number} con mi Feedback
                          {paidDraftRound &&
                            ` (Pago ~${formatEur(phase2Estimates.regenerateFeedback)}/ronda)`}
                        </span>
                        <CostOkBadge
                          estimatedEur={phase2Estimates.regenerateFeedback}
                          remainingEur={remainingEur}
                          apiKeyReady={apiKeyReady}
                          tone="onGold"
                        />
                      </button>
                    )}

                    <label className="text-xs text-[#475569] inline-flex items-center gap-1.5">
                      <span>Vueltas</span>
                      <select
                        aria-label="Máximo de vueltas de generación"
                        value={literalFeedbackDetected ? 1 : maxChapterRounds}
                        disabled={isBusy || literalFeedbackDetected}
                        onChange={(event) =>
                          onChangeMaxChapterRounds(Number(event.target.value) as 1 | 2)
                        }
                        className="bg-white/85 border border-slate-200/80 rounded-[14px] px-2.5 py-1.5 text-xs text-[#0f172a]"
                      >
                        <option value={1}>1 · Aplicar/generar + 2 revisores</option>
                        <option value={2}>2 · Permitir una corrección conjunta</option>
                      </select>
                    </label>
                  </div>
                </div>

                {/* Grouped Secondary Actions (Non-overlapping) */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy || !isChapterUnlocked}
                    onClick={() => onCertifyChapterOutline(selectedChapter.number)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border disabled:opacity-50 rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                      paidAuditOutline
                        ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border-[#ef4444]'
                        : 'text-[#0f172a] bg-white/80 hover:bg-white border-white/80'
                    }`}
                  >
                    <ShieldCheck className={`w-3.5 h-3.5 ${paidAuditOutline ? 'text-white' : 'text-[#0ea5e9]'}`} aria-hidden="true" />
                    <span>
                      {outlineCertified ? 'Re-auditar Esbozo' : 'Auditar Esbozo 2A/2B'}
                      {paidAuditOutline && ` (Pago ~${formatEur(phase2Estimates.auditOutline)})`}
                    </span>
                    <CostOkBadge
                      estimatedEur={phase2Estimates.auditOutline}
                      remainingEur={remainingEur}
                      apiKeyReady={apiKeyReady}
                      tone="onDark"
                    />
                  </button>

                  {activeVersion && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRunCriticQA(selectedChapter.number, selectedLang)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border disabled:opacity-50 rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                        paidReviewOnly
                          ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border-[#ef4444]'
                          : 'text-[#0f172a] bg-white/80 hover:bg-white border-white/80'
                      }`}
                    >
                      <Scale className={`w-3.5 h-3.5 ${paidReviewOnly ? 'text-white' : 'text-[#0ea5e9]'}`} aria-hidden="true" />
                      <span>
                        {selectedLang === 'ES'
                          ? 'Revisar 2A + 2B (sin reescribir)'
                          : 'Auditar QA (Agente 4)'}
                        {paidReviewOnly &&
                          ` (Pago ~${formatEur(selectedLang === 'ES' ? phase2Estimates.criticQa * 2 : phase2Estimates.criticQa)})`}
                      </span>
                      <CostOkBadge
                        estimatedEur={phase2Estimates.criticQa}
                        remainingEur={remainingEur}
                        apiKeyReady={apiKeyReady}
                        tone="onDark"
                      />
                    </button>
                  )}

                  {esVersion && (isDraftOrResumePrimary || isValidatePrimary) && (
                    <button
                      type="button"
                      disabled={isBusy || !isChapterUnlocked || !esVersion}
                      onClick={() =>
                        onRegenerateChapterWithFeedback(
                          selectedChapter.number,
                          localChapterFeedback,
                          liveEditorNotes
                        )
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer ${
                        paidDraftRound
                          ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border-[#ef4444]'
                          : 'text-[#0f172a] bg-white/85 hover:bg-white border-[#0ea5e9]/45'
                      }`}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${paidDraftRound ? 'text-white' : 'text-[#0ea5e9]'}`} aria-hidden="true" />
                      <span>
                        Re-generar Cap. {selectedChapter.number} con Feedback
                        {paidDraftRound &&
                          ` (Pago ~${formatEur(phase2Estimates.regenerateFeedback)}/ronda)`}
                      </span>
                      <CostOkBadge
                        estimatedEur={phase2Estimates.regenerateFeedback}
                        remainingEur={remainingEur}
                        apiKeyReady={apiKeyReady}
                        tone="onDark"
                      />
                    </button>
                  )}

                  {!isLastChapter && (
                    <button
                      type="button"
                      disabled={isBusy || !isChapterUnlocked || !esVersion || !canValidate}
                      onClick={() => onValidateChapterAndNext(selectedChapter.number, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#047857] bg-[#10b981]/12 hover:bg-[#10b981]/20 border border-[#10b981]/35 disabled:opacity-40 disabled:cursor-not-allowed rounded-full transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#10b981] shrink-0" aria-hidden="true" />
                      <span>Validar y pasar al Cap. {selectedChapter.number + 1}</span>
                    </button>
                  )}

                  {esVersion && (
                    <button
                      type="button"
                      disabled={isBusy || !esVersion}
                      onClick={() => onReviewGlobalDocuments(selectedChapter.number)}
                      title={`Lee Word y PDF 1–${selectedChapter.number} y comprueba su coincidencia. Si están completos, revisa la coherencia con IA o reutiliza el informe vigente.`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0f172a] bg-white/80 hover:bg-white border border-white/80 disabled:opacity-40 disabled:cursor-not-allowed rounded-full transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>Revisar Word/PDF + coherencia (Cap. 1–{selectedChapter.number})</span>
                    </button>
                  )}
                </div>

                {/* Outline Audit Status Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0f172a]">
                        Auditor 2A (Continuidad / POV / Ética)
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          selectedChapter.outlineAudit?.agent2A.passed
                            ? 'text-[#047857]'
                            : selectedChapter.outlineAudit
                              ? 'text-[#b45309]'
                              : 'text-[#64748b]'
                        }`}
                      >
                        {selectedChapter.outlineAudit
                          ? `${selectedChapter.outlineAudit.agent2A.score}/10`
                          : 'Sin auditar'}
                      </span>
                    </div>
                    {selectedChapter.outlineAudit && (
                      <p className="text-[#475569] mt-1.5 leading-relaxed">
                        {selectedChapter.outlineAudit.agent2A.diagnosis}
                      </p>
                    )}
                  </div>

                  <div className="p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0f172a]">
                        Auditor 2B (Calidez / Imprevisibilidad)
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          selectedChapter.outlineAudit?.agent2B.passed
                            ? 'text-[#047857]'
                            : selectedChapter.outlineAudit
                              ? 'text-[#b45309]'
                              : 'text-[#64748b]'
                        }`}
                      >
                        {selectedChapter.outlineAudit
                          ? `${selectedChapter.outlineAudit.agent2B.score}/10`
                          : 'Sin auditar'}
                      </span>
                    </div>
                    {selectedChapter.outlineAudit && (
                      <p className="text-[#475569] mt-1.5 leading-relaxed">
                        {selectedChapter.outlineAudit.agent2B.diagnosis}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            );
          })()}

          {/* ================================================================= */}
          {/* 3. OUTPUT: MANUSCRIPT READER, LANGUAGES & EXPORT                  */}
          {/* ================================================================= */}
          <section className="glass-card rounded-[24px] border border-white/80 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200/70 bg-white/45 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#10b981]/12 border border-[#10b981]/30 text-[10px] font-mono font-semibold tracking-wider uppercase text-[#047857]">
                3. OUTPUT · Manuscrito (ES) y Exportación
              </span>
              <span className="text-[11px] text-[#64748b]">
                Las traducciones (EN, FR, PT, IT, DE) se generan al final en <strong className="text-[#0f172a]">Exportación y Cierre</strong>.
              </span>
            </div>
            {/* Language badge + Export / View Mode */}
            <div className="px-5 py-3.5 border-b border-slate-200/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full bg-[#0ea5e9] text-white shadow-xs">
                  <span className="font-mono">ES</span>
                  {esVersion && <Check className="w-3 h-3 text-white" aria-hidden="true" />}
                  {esVersion?.qaReport && (
                    <span className="font-mono text-[10px] tabular-nums text-white/90">
                      {unusableReview ? 'Sin dictamen' : `${esVersion.qaReport.score}/10`}
                    </span>
                  )}
                </span>
                <span className="text-xs font-medium text-[#475569]">Español (idioma base de producción)</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeVersion && (
                  <button
                    type="button"
                    disabled={isExportingChapter}
                    onClick={() => void handleExportChapterPdf()}
                    title={`Descargar Capítulo ${selectedChapter.number} (${selectedLang}) en PDF Unicode (« » y —) + Word .docx editable para Word / Google Docs (0 €)`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#0f172a] bg-white/85 hover:bg-white border border-[#0ea5e9]/40 disabled:opacity-50 rounded-full transition-colors whitespace-nowrap cursor-pointer shadow-xs"
                  >
                    {isExportingChapter ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#0ea5e9] animate-spin" aria-hidden="true" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
                    )}
                    <span>
                      {isExportingChapter
                        ? 'Generando PDF + Word…'
                        : `Descargar Cap. ${selectedChapter.number} (PDF + Word)`}
                    </span>
                  </button>
                )}

                {activeVersion && (
                  <div className="inline-flex items-center rounded-full border border-white/80 bg-white/60 p-0.5">
                    <button
                      type="button"
                      onClick={() => setTextViewMode('read')}
                      className={`px-3 py-1 text-[11px] font-semibold rounded-full transition-colors cursor-pointer ${
                        textViewMode === 'read'
                          ? 'bg-[#0ea5e9] text-white'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      Lectura
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextViewMode('edit')}
                      className={`px-3 py-1 text-[11px] font-semibold rounded-full transition-colors cursor-pointer ${
                        textViewMode === 'edit'
                          ? 'bg-[#0ea5e9] text-white'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      Editar
                    </button>
                  </div>
                )}
              </div>
            </div>

            {pdfNotice && (
              <div className="px-5 py-2.5 bg-[#10b981]/12 border-b border-[#10b981]/30 text-[#047857] text-xs flex items-center justify-between gap-4">
                <span>{pdfNotice}</span>
                <button
                  type="button"
                  onClick={() => setPdfNotice(null)}
                  className="underline text-[11px] shrink-0 cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            )}

            {production && selectedLang === 'ES' && (
              <div className="px-5 py-4 border-b border-slate-200/70 bg-white/40 text-xs text-[#475569] space-y-2">
                <p className="font-bold text-[#0f172a]">
                  {production.status === 'certified' ? 'Doble revisión: 10/10 · Pendiente de vuestra lectura'
                    : production.status === 'interrupted' ? 'Interrumpido · Se conserva el progreso para reanudar'
                    : production.status === 'pending' ? 'Pendiente de correcciones o nueva revisión'
                    : 'Generación y revisiones en curso'}
                </p>
                <p>2A Continuidad: {isUnusableReview(production.reviewerA) ? 'sin dictamen válido' : production.reviewerA ? `${production.reviewerA.score}/10` : 'pendiente'}
                  {' · '}2B Literatura: {isUnusableReview(production.reviewerB) ? 'sin dictamen válido' : production.reviewerB ? `${production.reviewerB.score}/10` : 'pendiente'}</p>
                {production.mode === 'literal' && production.literalCheck?.verified && (
                  <p>{production.literalCheck.applied} sustitución(es) local(es) verificada(s). Resto del texto idéntico al original. Sin llamada al escritor.</p>
                )}
                <p>{measuredCalls.length} llamadas medidas · {runTokens.toLocaleString('es-ES')} tokens · {formatEur(runCost, { approx: true })} a tarifa de pago</p>
                  <p className="text-[#64748b]">El importe es una equivalencia estimada; la cuota gratuita se mide en peticiones y tokens. Una vuelta no reescribe automáticamente; dos permiten una corrección conjunta.</p>
                {production.error && <p className="text-[#b91c1c] font-medium">{production.error}</p>}
                {unusableReview && <div className="text-[#b45309]">
                  <p>La revisión no ha podido verificarse. No es una nota literaria de 1/10 ni una orden de reescribir el capítulo.</p>
                  <button type="button" disabled={isBusy} onClick={() => onRunCriticQA(selectedChapter.number, 'ES')}
                    className="mt-2 underline disabled:opacity-50 font-semibold">Reintentar revisión 2A/2B sin reescribir (consume revisión)</button>
                </div>}
                {!selectedChapter.humanValidated && production.status === 'certified' &&
                  (!hasCurrentEditorialChecks(production.reviewerA) || !hasCurrentEditorialChecks(production.reviewerB)) &&
                  <p className="text-[#b45309]">Dictámenes anteriores al control documentado actual. Usa «Revisar 2A + 2B (sin reescribir)» antes de validar.</p>}
                {[['2A', production.reviewerA], ['2B', production.reviewerB]].map(([label, value]) => {
                  const report = typeof value === 'string' ? undefined : value;
                  return report?.checks?.length ? <details key={String(label)}>
                    <summary className="cursor-pointer font-semibold text-[#0ea5e9]">Contrastes documentados {String(label)}</summary>
                    {report.checks.map(check => <div key={check.category} className="mt-2 border-l-2 border-[#0ea5e9]/40 pl-3">
                      <p>{check.category} · {check.status}: {check.explanation}</p>
                      {check.manuscriptEvidence && <p>Texto: «{check.manuscriptEvidence}»</p>}
                      {check.sourceEvidence && <p>Referencia: «{check.sourceEvidence}»</p>}
                    </div>)}
                  </details> : null;
                })}
                {production.status === 'pending' && production.mode === 'literal' && (
                  <p>La corrección literal queda guardada sin reescrituras automáticas. Revisa los dictámenes y añade feedback si hay incidencias.</p>
                )}
                {production.status === 'pending' && production.mode !== 'literal' && production.round === 1 && !production.error && !unusableReview && (
                  <p>Para aplicar juntas las observaciones, selecciona dos vueltas y pulsa «Continuar revisión/corrección», o añade vuestro feedback.</p>
                )}
              </div>
            )}

            {/* Editorial diagnosis (visible when audited) */}
            {activeQA && (
              <div className="px-5 py-4 bg-white/55 border-b border-slate-200/70 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-[#0f172a]">
                      {selectedLang === 'ES' && production ? 'Dictámenes de los revisores 2A y 2B' : `Diagnóstico del Agente 4 · ${selectedLang}`}
                      <span
                        className={`ml-2 font-mono tabular-nums ${
                          activeQA.score >= 9
                            ? 'text-[#047857]'
                            : activeQA.score >= 7
                              ? 'text-[#b45309]'
                              : 'text-[#b91c1c]'
                        }`}
                      >
                        {selectedLang === 'ES' && unusableReview ? 'Sin dictamen completo' : `${activeQA.score}/10`}
                      </span>
                    </p>
                    <p className="text-xs text-[#475569] mt-1 leading-relaxed">{activeQA.diagnosis}</p>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || (selectedLang === 'ES' && unusableReview)}
                    onClick={() => {
                      if (selectedLang === 'ES') {
                        onDraftChapterEs(selectedChapter.number, activeQA.revisionNotes);
                      } else {
                        onTranscreateChapter(
                          selectedChapter.number,
                          selectedLang,
                          activeQA.revisionNotes
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-50 rounded-full transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Regenerar con notas del Crítico</span>
                    <CostOkBadge
                      estimatedEur={
                        selectedLang === 'ES'
                          ? phase2Estimates.regenerateFeedback
                          : phase2Estimates.transcreateOne
                      }
                      remainingEur={remainingEur}
                      apiKeyReady={apiKeyReady}
                      tone="onGold"
                    />
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-1">
                  {activeQA.strengths.length > 0 && (
                    <div>
                      <p className="font-mono text-[11px] font-semibold text-[#047857] mb-1">Fortalezas</p>
                      <ul className="list-disc pl-4 space-y-1 text-[#475569]">
                        {activeQA.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeQA.issues.length > 0 && (
                    <div>
                      <p className="font-mono text-[11px] font-semibold text-[#b45309] mb-1">Ajustes sugeridos</p>
                      <ul className="list-disc pl-4 space-y-1 text-[#475569]">
                        {activeQA.issues.map((issue, idx) => (
                          <li key={idx}>{issue}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Manuscript Reader / Editor */}
            <div className="p-6 min-h-[300px] bg-white/50">
              {activeVersion ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-xs font-mono text-[#64748b] pb-3 border-b border-slate-200/70 tabular-nums">
                    <span>
                      Edición {selectedLang} · {activeVersion.wordCount.toLocaleString('es-ES')} palabras
                    </span>
                    <span>Actualizado {activeVersion.updatedAt.slice(0, 16).replace('T', ' ')}</span>
                  </div>

                  {textViewMode === 'read' ? (
                    <div className="max-h-[580px] overflow-y-auto px-2">
                      <div className="max-w-[75ch] mx-auto">
                        <MarkdownRenderer content={activeVersion.text} variant="prose" />
                      </div>
                    </div>
                  ) : (
                    <textarea
                      disabled={isBusy}
                      value={activeVersion.text}
                      onChange={(e) =>
                        onUpdateChapterText(selectedChapter.number, selectedLang, e.target.value)
                      }
                      rows={22}
                      className="w-full p-4 rounded-[14px] bg-white/85 border border-slate-200/80 text-[#0f172a] font-mono text-[13px] leading-relaxed focus:outline-none focus:border-[#0ea5e9]"
                    />
                  )}
                </div>
              ) : selectedLang === 'ES' ? (
                <div className="py-12 text-center max-w-lg mx-auto space-y-4">
                  <p className="text-lg font-bold text-[#0f172a]">
                    Capítulo {selectedChapter.number} listo para redacción individual
                  </p>
                  <p className="text-xs text-[#475569] leading-relaxed">
                    En Fase 2 la producción es estrictamente capítulo a capítulo y en modo ultra-económico: al pulsar el botón, el Agente 3A redactará directamente el Capítulo {selectedChapter.number} (~2.400–2.600 palabras) en 1 sola llamada apoyándose en tu Mini-Libro aprobado, la Biblia y tus Directrices del Editor, y se detendrá automáticamente para tu validación antes de pasar al Capítulo {Math.min(sortedChapters.length, selectedChapter.number + 1)}.
                  </p>
                  <button
                    type="button"
                    disabled={isBusy || !isChapterUnlocked}
                    onClick={() =>
                      onProduceSingleChapter(
                        selectedChapter.number,
                        localChapterFeedback,
                        liveEditorNotes
                      )
                    }
                    className={`inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold disabled:opacity-50 rounded-full transition-all cursor-pointer shadow-sm ${
                      paidDraftRound
                        ? 'paid-fallback-btn text-white bg-[#dc2626] hover:bg-[#ef4444] border border-[#ef4444]'
                        : 'text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105'
                    }`}
                  >
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>Redactar Capítulo {selectedChapter.number} y pasar doble revisión</span>
                    <CostOkBadge
                      estimatedEur={phase2Estimates.draftChapter}
                      remainingEur={remainingEur}
                      apiKeyReady={apiKeyReady}
                      tone="onGold"
                    />
                  </button>
                </div>
              ) : (
                <div className="py-14 text-center max-w-md mx-auto space-y-4">
                  <p className="text-sm text-[#475569]">
                    {esVersion
                      ? `Sin transcreación en ${selectedLang} todavía.`
                      : `Primero debes redactar el capítulo maestro en Español (ES) antes de transcrear a ${selectedLang}.`}
                  </p>
                  {esVersion && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        onTranscreateChapter(
                          selectedChapter.number,
                          selectedLang as TargetLanguageCode
                        )
                      }
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-50 rounded-full transition-all cursor-pointer shadow-sm"
                    >
                      <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Transcrear este capítulo a {selectedLang} (Flash-Lite · minimal)</span>
                      <CostOkBadge
                        estimatedEur={phase2Estimates.transcreateOne}
                        remainingEur={remainingEur}
                        apiKeyReady={apiKeyReady}
                        tone="onGold"
                      />
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

        </div>
      </div>

      {/* Penúltima posición: Feedback del Editor (plegado por defecto si está vacío) */}
      <details
        open={Boolean(localChapterFeedback.trim())}
        className="glass-card rounded-[24px] border border-white/80 overflow-hidden"
      >
        <summary className="px-5 py-3.5 cursor-pointer select-none flex items-center justify-between gap-3 text-xs font-semibold text-[#0f172a] hover:bg-white/40 transition-colors">
          <span>
            Feedback y Directrices del Editor — Capítulo {selectedChapter.number}
            <span className="ml-2 font-normal text-[#64748b]">(opcional, paso previo a la revisión global)</span>
          </span>
          <span className="text-[11px] font-mono text-[#0ea5e9]">Desplegar / Plegar</span>
        </summary>
        <div className="px-5 pb-5 pt-2 border-t border-slate-200/60 space-y-3">
          <p className="text-xs text-[#475569] leading-relaxed">{literalFeedbackNotice}</p>
          <EditorFeedbackPanel
            editorNotes={editorNotes}
            onChangeEditorNotes={setLiveEditorNotes}
            onSaveEditorNotes={onSaveEditorNotes}
            driveConnected={driveConnected}
            feedbackHistory={feedbackHistory}
            activeBookNumber={book.bookNumber}
            onToggleFeedbackHistoryActive={onToggleFeedbackHistoryActive}
            onDeleteFeedbackHistoryEntry={onDeleteFeedbackHistoryEntry}
            title={`Feedback y Directrices del Editor — Capítulo ${selectedChapter.number}`}
            subtitle="Paso opcional previo a la revisión global: dicta por voz (es-ES, gratis, 0 tokens) o escribe tus correcciones para este capítulo o directrices globales."
            chapterContext={{
              chapterNumber: selectedChapter.number,
              chapterTitle: selectedChapter.title,
              chapterFeedback: localChapterFeedback,
              onChangeChapterFeedback: (val) => setLocalChapterFeedback(val),
              onSaveChapterFeedback: (val) => onSaveChapterFeedback(selectedChapter.number, val),
            }}
          />
        </div>
      </details>

      {globalContinuityPanel}
    </div>
  );
};
