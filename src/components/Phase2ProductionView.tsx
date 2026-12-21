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
      <div className="py-16 px-6 rounded-lg border border-[#252A33] bg-[#121418] text-center max-w-xl mx-auto my-8 space-y-4">
        <Lock className="w-7 h-7 text-[#D4A359] mx-auto" aria-hidden="true" />
        <h1 className="font-editorial text-2xl font-semibold text-[#F5F2EB]">
          Fase 2 bloqueada por Puerta Humana
        </h1>
        <p className="text-sm text-[#9EA4B0] leading-relaxed">
          Para iniciar la redacción estricta capítulo a capítulo del{' '}
          <span className="text-[#F4F1EA] font-medium">Libro {book.bookNumber}</span>, primero debes completar y aprobar el Mini-Libro en Fase 1.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={onGoToPhase1}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors cursor-pointer"
          >
            <span>Volver a Fase 1 · Escaleta</span>
          </button>
        </div>
      </div>
    );
  }

  if (!selectedChapter) {
    return (
      <div className="p-8 rounded-lg border border-[#22262E] bg-[#121418] text-center">
        <p className="text-sm text-[#A5AAB5]">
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
      setPdfNotice(
        `Capítulo ${selectedChapter.number} (${selectedLang}) descargado en PDF Unicode (« » y — intactos) + Word .docx editable para Word / Google Docs (${activeVersion.wordCount.toLocaleString('es-ES')} palabras).`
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
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#22262E]">
        <div>
          <p className="text-xs font-mono text-[#34D399]">
            Fase 2 · Producción Estricta Capítulo a Capítulo · Libro {book.bookNumber}
          </p>
          <h1 className="font-editorial text-2xl font-semibold text-[#F5F2EB] mt-1">
            {book.title}
          </h1>
          <p className="text-xs font-mono text-[#949AA6] mt-1.5 tabular-nums">
            Validados por el Editor: {validationStats.validated}/{sortedChapters.length} · Redactados ES: {validationStats.draftedEs}/{sortedChapters.length} · Volumen ES: {totalWordsEs.toLocaleString('es-ES')} palabras
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {validationStats.allValidated ? (
            <button
              type="button"
              onClick={onGoToPhase3}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#07150E] bg-[#34D399] hover:bg-[#4AE0A9] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Ir a Fase 3 · Ensamblaje Final</span>
            </button>
          ) : (
            <div className="px-3.5 py-2 rounded-md border border-[#2A303B] bg-[#13161C] text-xs font-mono text-[#D4A359] tabular-nums">
              Capítulo activo en cola: Cap. {validationStats.nextUnlockedChapter}/{sortedChapters.length} (validación obligatoria 1 a 1)
            </div>
          )}
        </div>
      </div>

      {lockedClickHint && (
        <div className="px-4 py-2.5 rounded-md bg-[#231B12] border border-[#6E4F23] text-xs text-[#F3D19C] flex items-center justify-between gap-3">
          <span>{lockedClickHint}</span>
          <button
            type="button"
            onClick={() => setLockedClickHint(null)}
            className="underline text-[11px] shrink-0 cursor-pointer"
          >
            Entendido
          </button>
        </div>
      )}

      {/* Main Split: Chapter Sidebar + Active Chapter Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Chapter Navigator (Strict Sequential Unlock) */}
        <div className="lg:col-span-4 xl:col-span-3 rounded-lg border border-[#22262E] bg-[#111317] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#22262E] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#E8E6E1]">
              Capítulos ({sortedChapters.length})
            </span>
            <span className="text-[11px] font-mono text-[#7C828E]">
              {validationStats.validated}/{sortedChapters.length} validados
            </span>
          </div>
          <div className="max-h-[720px] overflow-y-auto divide-y divide-[#1A1E25]">
            {sortedChapters.map((ch) => {
              const isSelected = ch.number === selectedChapter.number;
              const unlocked = ch.number <= validationStats.nextUnlockedChapter;
              const isValidated = Boolean(ch.humanValidated);
              const hasEs = Boolean(ch.versions.ES?.text?.trim());
              const transCount = TARGET_LANGUAGES.filter((l) => Boolean(ch.versions[l])).length;

              const statusLabel = isValidated
                ? transCount > 0
                  ? `Validado +${transCount}`
                  : 'Validado ✓'
                : hasEs
                  ? 'En revisión'
                  : unlocked
                    ? 'Disponible'
                    : 'Bloqueado';

              const statusClass = isValidated
                ? 'text-[#34D399]'
                : hasEs
                  ? 'text-[#D4A359]'
                  : unlocked
                    ? 'text-[#93B8E8]'
                    : 'text-[#5A606B]';

              return (
                <button
                  key={ch.number}
                  type="button"
                  onClick={() => {
                    if (!unlocked) {
                      setLockedClickHint(
                        `Modo estricto 1 a 1: primero debes revisar y validar el Capítulo ${validationStats.nextUnlockedChapter} para desbloquear el Capítulo ${ch.number}.`
                      );
                      return;
                    }
                    setLockedClickHint(null);
                    onSelectChapterNumber(ch.number);
                  }}
                  className={`w-full text-left px-4 py-3 transition-colors ${
                    !unlocked
                      ? 'opacity-50 cursor-not-allowed bg-[#0D0F13]'
                      : isSelected
                        ? 'bg-[#1A1E26] cursor-pointer'
                        : 'hover:bg-[#15181E] cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        ch.pov === 'Claire' ? 'text-[#E3B773]' : 'text-[#93B8E8]'
                      }`}
                    >
                      {!unlocked && <Lock className="w-3 h-3 text-[#656B77]" aria-hidden="true" />}
                      {isValidated && <Check className="w-3 h-3 text-[#34D399]" aria-hidden="true" />}
                      <span>
                        {String(ch.number).padStart(2, '0')} · {ch.pov}
                      </span>
                    </span>
                    <span className={statusClass}>{statusLabel}</span>
                  </div>
                  <p
                    className={`text-xs mt-1 truncate ${
                      isSelected ? 'text-[#F5F2EB] font-medium' : 'text-[#B6B9C0]'
                    }`}
                  >
                    {ch.title}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Chapter Production Desk */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-6">
          {/* Chapter Metadata & Single-Chapter Production CTA */}
          <section className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-4">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-[#1E222A]">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#949AA6] tabular-nums">
                  <span>
                    Capítulo {selectedChapter.number} de {sortedChapters.length} · POV exclusivo:{' '}
                    <span
                      className={
                        selectedChapter.pov === 'Claire' ? 'text-[#E3B773]' : 'text-[#93B8E8]'
                      }
                    >
                      {selectedChapter.pov}
                    </span>{' '}
                    · {selectedChapter.timePlane} · Meta {selectedChapter.targetWords} palabras
                  </span>
                  {selectedChapter.humanValidated && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0F241B] border border-[#236243] text-[#34D399] text-[11px]">
                      <Check className="w-3 h-3" aria-hidden="true" />
                      Validado
                    </span>
                  )}
                </div>
                <h2 className="font-editorial text-xl font-semibold text-[#F5F2EB] mt-1">
                  {selectedChapter.title}
                </h2>
                <p className="text-xs text-[#AEB3BD] mt-2 leading-relaxed">
                  {selectedChapter.synopsis}
                </p>
                <p className="text-xs text-[#8D939E] mt-1.5">
                  <span className="text-[#D4A359]">Microhistoria:</span> {selectedChapter.microStory}{' '}
                  · <span className="text-[#D4A359]">Siembra:</span> {selectedChapter.foreshadowingSeed}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-[#AEB3BD]">
                  Vueltas{' '}
                  <select aria-label="Máximo de vueltas de generación" value={literalFeedbackDetected ? 1 : maxChapterRounds} disabled={isBusy || literalFeedbackDetected}
                    onChange={event => onChangeMaxChapterRounds(Number(event.target.value) as 1 | 2)}
                    className="bg-[#181B22] border border-[#2D323E] rounded px-2 py-2">
                    <option value={1}>1 · Aplicar/generar + 2 revisores</option>
                    <option value={2}>2 · Permitir una corrección conjunta</option>
                  </select>
                </label>
                <span className="text-xs text-[#AEB3BD]">Pausa por modelo: escritor {modelPauseSeconds('gemini-4-hydrogen')}s · revisores {modelPauseSeconds('gemini-3.1-flash-lite')}s</span>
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
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    (literalFeedbackDetected ? paidReviewOnly : paidDraftRound)
                      ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border border-[#FCA5A5]/60'
                      : 'text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E]'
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

                <button
                  type="button"
                  disabled={isBusy || !isChapterUnlocked}
                  onClick={() => onCertifyChapterOutline(selectedChapter.number)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    paidAuditOutline
                      ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border-[#FCA5A5]/60'
                      : 'text-[#E8E6E1] bg-[#191D24] hover:bg-[#232833] border-[#2F3542]'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                  <span>
                    {outlineCertified ? 'Re-auditar Esbozo (opcional)' : 'Auditar Esbozo 2A/2B (opcional)'}
                    {paidAuditOutline && ` (Pago ~${formatEur(phase2Estimates.auditOutline)})`}
                  </span>
                  <CostOkBadge
                    estimatedEur={phase2Estimates.auditOutline}
                    remainingEur={remainingEur}
                    apiKeyReady={apiKeyReady}
                    tone="onDark"
                  />
                </button>
              </div>
            </div>

            {/* Outline Audit Status Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded bg-[#0E1014] border border-[#1E222A]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#DFDCD5]">Auditor 2A (Continuidad / POV / Ética)</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      selectedChapter.outlineAudit?.agent2A.passed
                        ? 'text-[#34D399]'
                        : selectedChapter.outlineAudit
                          ? 'text-[#F59E0B]'
                          : 'text-[#6E7480]'
                    }`}
                  >
                    {selectedChapter.outlineAudit
                      ? `${selectedChapter.outlineAudit.agent2A.score}/10`
                      : 'Sin auditar'}
                  </span>
                </div>
                {selectedChapter.outlineAudit && (
                  <p className="text-[#A5AAB5] mt-1.5 leading-relaxed">
                    {selectedChapter.outlineAudit.agent2A.diagnosis}
                  </p>
                )}
              </div>

              <div className="p-3.5 rounded bg-[#0E1014] border border-[#1E222A]">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#DFDCD5]">Auditor 2B (Calidez / Imprevisibilidad)</span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      selectedChapter.outlineAudit?.agent2B.passed
                        ? 'text-[#34D399]'
                        : selectedChapter.outlineAudit
                          ? 'text-[#F59E0B]'
                          : 'text-[#6E7480]'
                    }`}
                  >
                    {selectedChapter.outlineAudit
                      ? `${selectedChapter.outlineAudit.agent2B.score}/10`
                      : 'Sin auditar'}
                  </span>
                </div>
                {selectedChapter.outlineAudit && (
                  <p className="text-[#A5AAB5] mt-1.5 leading-relaxed">
                    {selectedChapter.outlineAudit.agent2B.diagnosis}
                  </p>
                )}
              </div>
            </div>

            {selectedChapter.detailedOutline && (
              <details className="group rounded bg-[#0D0F13] border border-[#1E222A]">
                <summary className="px-4 py-2.5 text-xs font-medium text-[#CFCBC2] hover:text-[#F5F2EB] cursor-pointer select-none flex items-center justify-between">
                  <span>Ver esbozo escénico detallado (Agente 1)</span>
                  <span className="font-mono text-[11px] text-[#848A96]">
                    {outlineCertified ? 'Certificado 10/10' : 'Borrador'}
                  </span>
                </summary>
                <div className="px-4 pb-4 pt-2 border-t border-[#1A1E25]">
                  <MarkdownRenderer content={selectedChapter.detailedOutline} variant="compact" />
                </div>
              </details>
            )}
          </section>

          {/* Manuscript & Multilingual Transcreation Desk (6 Languages + Agent 4 Critic QA) */}
          <section className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
            {/* Language Tabs + Actions */}
            <div className="px-5 py-3.5 border-b border-[#22262E] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 max-w-full">
                {LANGUAGES.map((lang) => {
                  const version = selectedChapter.versions[lang.code];
                  const isSel = selectedLang === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => setSelectedLang(lang.code)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isSel
                          ? 'bg-[#1E222B] text-[#F5F2EB] border border-[#D4A359]/60'
                          : 'text-[#8B919E] hover:text-[#DFDCD5] border border-transparent'
                      }`}
                    >
                      <span className="font-mono">{lang.code}</span>
                      {version && <Check className="w-3 h-3 text-[#34D399]" aria-hidden="true" />}
                      {version?.qaReport && (
                        <span className="font-mono text-[10px] text-[#D4A359] tabular-nums">
                          {lang.code === 'ES' && unusableReview ? 'Sin dictamen' : `${version.qaReport.score}/10`}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {esVersion && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onTranscreateChapterAll5(selectedChapter.number)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      paidTranscreateAll5
                        ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border-[#FCA5A5]/60'
                        : 'text-[#E5E2DB] bg-[#181B22] hover:bg-[#222630] border-[#2D323E]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Transcrear 5 idiomas (Flash-Lite · minimal)
                      {paidTranscreateAll5 && ` (Pago ~${formatEur(phase2Estimates.transcreateAll5)})`}
                    </span>
                    <CostOkBadge
                      estimatedEur={phase2Estimates.transcreateAll5}
                      remainingEur={remainingEur}
                      apiKeyReady={apiKeyReady}
                      tone="onDark"
                    />
                  </button>
                )}

                {activeVersion && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onRunCriticQA(selectedChapter.number, selectedLang)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      paidReviewOnly
                        ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border-[#FCA5A5]/60'
                        : 'text-[#E5E2DB] bg-[#181B22] hover:bg-[#222630] border-[#2D323E]'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                    <span>
                      {selectedLang === 'ES' ? 'Revisar 2A + 2B (sin reescribir)' : 'Auditar QA (Agente 4)'}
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

                {activeVersion && (
                  <button
                    type="button"
                    disabled={isExportingChapter}
                    onClick={() => void handleExportChapterPdf()}
                    title={`Descargar Capítulo ${selectedChapter.number} (${selectedLang}) en PDF Unicode (« » y —) + Word .docx editable para Word / Google Docs (0 €)`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F5F2EB] bg-[#181B22] hover:bg-[#232834] border border-[#D4A359]/50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isExportingChapter ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#D4A359] animate-spin" aria-hidden="true" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                    )}
                    <span>
                      {isExportingChapter
                        ? 'Generando PDF + Word…'
                        : `Descargar Cap. ${selectedChapter.number} (PDF + Word)`}
                    </span>
                  </button>
                )}

                {activeVersion && (
                  <div className="inline-flex items-center rounded-md border border-[#262B35] bg-[#0C0E12] p-0.5">
                    <button
                      type="button"
                      onClick={() => setTextViewMode('read')}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        textViewMode === 'read'
                          ? 'bg-[#1F232C] text-[#F5F2EB]'
                          : 'text-[#848A96] hover:text-[#DFDCD5]'
                      }`}
                    >
                      Lectura
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextViewMode('edit')}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        textViewMode === 'edit'
                          ? 'bg-[#1F232C] text-[#F5F2EB]'
                          : 'text-[#848A96] hover:text-[#DFDCD5]'
                      }`}
                    >
                      Editar
                    </button>
                  </div>
                )}
              </div>
            </div>

            {pdfNotice && (
              <div className="px-5 py-2.5 bg-[#101F18] border-b border-[#1F4A36] text-[#9EE6C4] text-xs flex items-center justify-between gap-4">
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
              <div className="px-5 py-4 border-b border-[#22262E] text-xs text-[#C2C5CC] space-y-2">
                <p className="font-semibold text-[#F4F1EA]">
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
                  <p className="text-[#8D939E]">El importe es una equivalencia estimada; la cuota gratuita se mide en peticiones y tokens. Una vuelta no reescribe automáticamente; dos permiten una corrección conjunta.</p>
                {production.error && <p className="text-[#F4B4BE]">{production.error}</p>}
                {unusableReview && <div className="text-[#E9C681]">
                  <p>La revisión no ha podido verificarse. No es una nota literaria de 1/10 ni una orden de reescribir el capítulo.</p>
                  <button type="button" disabled={isBusy} onClick={() => onRunCriticQA(selectedChapter.number, 'ES')}
                    className="mt-2 underline disabled:opacity-50">Reintentar revisión 2A/2B sin reescribir (consume revisión)</button>
                </div>}
                {!selectedChapter.humanValidated && production.status === 'certified' &&
                  (!hasCurrentEditorialChecks(production.reviewerA) || !hasCurrentEditorialChecks(production.reviewerB)) &&
                  <p className="text-[#E9C681]">Dictámenes anteriores al control documentado actual. Usa «Revisar 2A + 2B (sin reescribir)» antes de validar.</p>}
                {[['2A', production.reviewerA], ['2B', production.reviewerB]].map(([label, value]) => {
                  const report = typeof value === 'string' ? undefined : value;
                  return report?.checks?.length ? <details key={String(label)}>
                    <summary className="cursor-pointer text-[#D4A359]">Contrastes documentados {String(label)}</summary>
                    {report.checks.map(check => <div key={check.category} className="mt-2 border-l border-[#424854] pl-3">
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
              <div className="px-5 py-4 bg-[#14171E] border-b border-[#22262E] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#F4F1EA]">
                      {selectedLang === 'ES' && production ? 'Dictámenes de los revisores 2A y 2B' : `Diagnóstico del Agente 4 · ${selectedLang}`}
                      <span
                        className={`ml-2 font-mono tabular-nums ${
                          activeQA.score >= 9
                            ? 'text-[#34D399]'
                            : activeQA.score >= 7
                              ? 'text-[#D4A359]'
                              : 'text-[#F43F5E]'
                        }`}
                      >
                        {selectedLang === 'ES' && unusableReview ? 'Sin dictamen completo' : `${activeQA.score}/10`}
                      </span>
                    </p>
                    <p className="text-xs text-[#C2C5CC] mt-1 leading-relaxed">{activeQA.diagnosis}</p>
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
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                      <p className="font-mono text-[11px] text-[#34D399] mb-1">Fortalezas</p>
                      <ul className="list-disc pl-4 space-y-1 text-[#B9BDC6]">
                        {activeQA.strengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeQA.issues.length > 0 && (
                    <div>
                      <p className="font-mono text-[11px] text-[#F59E0B] mb-1">Ajustes sugeridos</p>
                      <ul className="list-disc pl-4 space-y-1 text-[#D8C5A0]">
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
            <div className="p-6 min-h-[300px] bg-[#0D0F13]">
              {activeVersion ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-xs font-mono text-[#848A96] pb-3 border-b border-[#1B1E25] tabular-nums">
                    <span>
                      Edición {selectedLang} · {activeVersion.wordCount.toLocaleString('es-ES')} palabras
                    </span>
                    <span>Actualizado {activeVersion.updatedAt.slice(0, 16).replace('T', ' ')}</span>
                  </div>

                  {textViewMode === 'read' ? (
                    <div className="max-h-[560px] overflow-y-auto pr-2">
                      <MarkdownRenderer content={activeVersion.text} variant="prose" />
                    </div>
                  ) : (
                    <textarea
                      disabled={isBusy}
                      value={activeVersion.text}
                      onChange={(e) =>
                        onUpdateChapterText(selectedChapter.number, selectedLang, e.target.value)
                      }
                      rows={22}
                      className="w-full p-4 rounded bg-[#0A0B0E] border border-[#22262E] text-[#DFDCD5] font-mono text-[13px] leading-relaxed focus:outline-none focus:border-[#D4A359]/60"
                    />
                  )}
                </div>
              ) : selectedLang === 'ES' ? (
                <div className="py-12 text-center max-w-lg mx-auto space-y-4">
                  <p className="font-editorial text-lg text-[#E5E2DB]">
                    Capítulo {selectedChapter.number} listo para redacción individual
                  </p>
                  <p className="text-xs text-[#8D939E] leading-relaxed">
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
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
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
                  <p className="text-sm text-[#CFCBC2]">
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
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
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

          {/* ================================================================= */}
          {/* HUMAN VALIDATION GATE & EDITOR FEEDBACK PANEL FOR CHAPTER N       */}
          {/* ================================================================= */}
          <p className="text-xs text-[#AEB3BD] leading-relaxed px-2">{literalFeedbackNotice}</p>
          <EditorFeedbackPanel
            editorNotes={editorNotes}
            onChangeEditorNotes={setLiveEditorNotes}
            onSaveEditorNotes={onSaveEditorNotes}
            driveConnected={driveConnected}
            feedbackHistory={feedbackHistory}
            activeBookNumber={book.bookNumber}
            onToggleFeedbackHistoryActive={onToggleFeedbackHistoryActive}
            onDeleteFeedbackHistoryEntry={onDeleteFeedbackHistoryEntry}
            title={`Feedback y Directrices del Editor — Revisión Capítulo ${selectedChapter.number}`}
            subtitle="Dicta por voz (es-ES, gratis, 0 tokens) o escribe tus correcciones específicas para este capítulo (o directrices globales). Luego elige entre regenerar solo este capítulo o validarlo para avanzar al siguiente."
            chapterContext={{
              chapterNumber: selectedChapter.number,
              chapterTitle: selectedChapter.title,
              chapterFeedback: localChapterFeedback,
              onChangeChapterFeedback: (val) => setLocalChapterFeedback(val),
              onSaveChapterFeedback: (val) => onSaveChapterFeedback(selectedChapter.number, val),
            }}
            footerActions={
              <div className="flex flex-wrap items-center gap-2.5">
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
                  title={
                    !esVersion
                      ? 'Primero redacta el Capítulo en ES para poder regenerarlo con feedback'
                      : `Reescribir solo el Capítulo ${selectedChapter.number} con tu feedback y detenerse para nueva revisión`
                  }
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    paidDraftRound
                      ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border-[#FCA5A5]/60'
                      : 'text-[#F5F2EB] bg-[#211C14] hover:bg-[#2E2518] border-[#D4A359]/60'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                  <span>
                    Re-generar Capítulo {selectedChapter.number} con mi Feedback
                    {paidDraftRound && ` (Pago ~${formatEur(phase2Estimates.regenerateFeedback)}/ronda)`}
                  </span>
                  <CostOkBadge
                    estimatedEur={phase2Estimates.regenerateFeedback}
                    remainingEur={remainingEur}
                    apiKeyReady={apiKeyReady}
                    tone="onDark"
                  />
                </button>

                {!isLastChapter && (
                  <button
                    type="button"
                    disabled={isBusy || !isChapterUnlocked || !esVersion || !canValidate}
                    onClick={() => onValidateChapterAndNext(selectedChapter.number, false)}
                    title={
                      !esVersion
                        ? 'Redacta el Capítulo en ES antes de validarlo'
                        : `Validar Capítulo ${selectedChapter.number} tal como está, guardar y pasar al Capítulo ${selectedChapter.number + 1}`
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#A7F3D0] bg-[#0F241B] hover:bg-[#163628] border border-[#34D399]/55 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#34D399] shrink-0" aria-hidden="true" />
                    <span>
                      Validar y pasar al Cap. {selectedChapter.number + 1}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#34D399] shrink-0" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy || !isChapterUnlocked || !esVersion || !canValidate}
                  onClick={() => onValidateChapterAndNext(selectedChapter.number, true)}
                  title={
                    !esVersion
                      ? 'Redacta el Capítulo en ES antes de validarlo'
                      : isLastChapter
                        ? `Validar Capítulo Final ${selectedChapter.number} y desbloquear Fase 3`
                        : nextHasDraft
                        ? `Validar y abrir el borrador existente del Capítulo ${selectedChapter.number + 1}, sin generar (0 tokens)`
                        : `Validar Capítulo ${selectedChapter.number}, guardar en Drive y generar Capítulo ${selectedChapter.number + 1}`
                  }
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold disabled:bg-[#23272F] disabled:text-[#666C78] disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    !isLastChapter && !nextHasDraft && paidDraftRound
                      ? 'text-white bg-[#B91C1C] hover:bg-[#DC2626] border border-[#FCA5A5]/60'
                      : 'text-[#07150E] bg-[#34D399] hover:bg-[#4AE0A9]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {isLastChapter
                      ? `Validar Capítulo ${selectedChapter.number} y Desbloquear Fase 3`
                      : nextHasDraft
                      ? `Validar y abrir Cap. ${selectedChapter.number + 1} · 0 tokens`
                      : `Validar Capítulo ${selectedChapter.number} y Generar Siguiente`}
                    {!isLastChapter && !nextHasDraft && paidDraftRound && ` (Pago ~${formatEur(phase2Estimates.draftChapter)}/ronda)`}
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

                <button
                  type="button"
                  disabled={isBusy || !esVersion}
                  onClick={() => onReviewGlobalDocuments(selectedChapter.number)}
                  title={`Lee Word y PDF 1–${selectedChapter.number} y comprueba su coincidencia. Si están completos, revisa la coherencia con IA o reutiliza el informe vigente.`}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#E5E7EB] bg-[#1F2937] hover:bg-[#374151] border border-[#4B5563] disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span>Revisar Word/PDF + coherencia (Cap. 1–{selectedChapter.number})</span>
                </button>
              </div>
            }
          />
        </div>
      </div>
    </div>
  );
};
