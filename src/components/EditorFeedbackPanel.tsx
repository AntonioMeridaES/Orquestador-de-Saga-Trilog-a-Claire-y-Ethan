import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  History,
  Mic,
  MicOff,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { BookNumber, EditorFeedbackRecord } from '../types/saga';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

interface EditorFeedbackPanelProps {
  /** Global directives saved across the entire saga (Phase 1, Phase 2, future books) */
  editorNotes: string;
  onChangeEditorNotes?: (notes: string) => void;
  onSaveEditorNotes: (notes: string) => void;
  /** Optional Phase 2 chapter-specific mode */
  chapterContext?: {
    chapterNumber: number;
    chapterTitle: string;
    chapterFeedback: string;
    onChangeChapterFeedback: (feedback: string) => void;
    onSaveChapterFeedback: (feedback: string) => void;
  };
  title?: string;
  subtitle?: string;
  driveConnected?: boolean;
  /** Permanent project-wide feedback history (Books 1, 2 & 3) */
  feedbackHistory?: EditorFeedbackRecord[];
  activeBookNumber?: BookNumber;
  onToggleFeedbackHistoryActive?: (recordId: string) => void;
  onDeleteFeedbackHistoryEntry?: (recordId: string) => void;
  /** Optional custom action buttons rendered in the footer right side */
  footerActions?: React.ReactNode;
}

function formatFeedbackDate(iso?: string): string {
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

export const EditorFeedbackPanel: React.FC<EditorFeedbackPanelProps> = ({
  editorNotes,
  onChangeEditorNotes,
  onSaveEditorNotes,
  chapterContext,
  title = 'Feedback y Directrices del Editor',
  subtitle = 'Escribe o dicta por voz (gratis, 0 tokens de IA) tus correcciones de estilo, tono, ritmo o giros. Se guardan en el historial permanente del proyecto y se inyectan automáticamente como reglas obligatorias para este libro y los siguientes.',
  driveConnected = false,
  feedbackHistory = [],
  activeBookNumber,
  onToggleFeedbackHistoryActive,
  onDeleteFeedbackHistoryEntry,
  footerActions,
}) => {
  const [activeScope, setActiveScope] = useState<'chapter' | 'global'>(
    chapterContext ? 'chapter' : 'global'
  );
  const [showHistory, setShowHistory] = useState(false);
  const [globalDraft, setGlobalDraft] = useState(editorNotes);
  const [chapterDraft, setChapterDraft] = useState(chapterContext?.chapterFeedback || '');
  const [isRecording, setIsRecording] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const isRecordingIntentRef = useRef(false);
  const activeScopeRef = useRef(activeScope);
  const chapterContextRef = useRef(chapterContext);
  const onChangeEditorNotesRef = useRef(onChangeEditorNotes);

  useEffect(() => {
    activeScopeRef.current = activeScope;
  }, [activeScope]);

  useEffect(() => {
    chapterContextRef.current = chapterContext;
  }, [chapterContext]);

  useEffect(() => {
    onChangeEditorNotesRef.current = onChangeEditorNotes;
  }, [onChangeEditorNotes]);

  // Sync local drafts when external props change (e.g. cloud sync, backup import, chapter switch)
  useEffect(() => {
    setGlobalDraft(editorNotes);
  }, [editorNotes]);

  useEffect(() => {
    if (chapterContext) {
      setChapterDraft(chapterContext.chapterFeedback || '');
    } else {
      setActiveScope('global');
    }
  }, [chapterContext?.chapterNumber, chapterContext?.chapterFeedback]);

  const stopRecording = () => {
    isRecordingIntentRef.current = false;
    setIsRecording(false);
    setInterimTranscript('');
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop race conditions
      }
      recognitionRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      isRecordingIntentRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore cleanup errors
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const appendTranscribedText = (chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;

    if (activeScopeRef.current === 'chapter' && chapterContextRef.current) {
      setChapterDraft((prev) => {
        const sep = prev.trim().length > 0 ? (prev.endsWith('\n') || prev.endsWith(' ') ? '' : ' ') : '';
        const next = `${prev}${sep}${clean}`;
        chapterContextRef.current?.onChangeChapterFeedback(next);
        return next;
      });
    } else {
      setGlobalDraft((prev) => {
        const sep = prev.trim().length > 0 ? (prev.endsWith('\n') || prev.endsWith(' ') ? '' : ' ') : '';
        const next = `${prev}${sep}${clean}`;
        onChangeEditorNotesRef.current?.(next);
        return next;
      });
    }
  };

  const handleToggleVoice = () => {
    setVoiceError(null);
    if (isRecording) {
      stopRecording();
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      setVoiceError(
        'Tu navegador no soporta dictado nativo (Web Speech API). Usa Chrome, Edge o Safari en escritorio/móvil, o escribe tus directrices manualmente.'
      );
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.lang = 'es-ES';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += text + ' ';
          } else {
            interimChunk += text;
          }
        }
        if (finalChunk.trim()) {
          appendTranscribedText(finalChunk);
        }
        setInterimTranscript(interimChunk.trim());
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceError(
            'Permiso de micrófono denegado. Activa el micrófono en la barra del navegador para usar el dictado por voz.'
          );
          stopRecording();
        } else if (event.error === 'no-speech') {
          // Keep listening silently if user pauses
        } else if (event.error !== 'aborted') {
          setVoiceError(`Error de dictado por voz (${event.error}). Puedes volver a pulsar «Dictar por voz».`);
          stopRecording();
        }
      };

      recognition.onend = () => {
        setInterimTranscript('');
        if (isRecordingIntentRef.current) {
          // Auto-restart continuous dictation when browser stops after brief silence
          try {
            recognition.start();
          } catch {
            stopRecording();
          }
        } else {
          setIsRecording(false);
        }
      };

      recognitionRef.current = recognition;
      isRecordingIntentRef.current = true;
      recognition.start();
      setIsRecording(true);
    } catch (err) {
      setVoiceError(
        err instanceof Error
          ? `No se pudo iniciar el micrófono: ${err.message}`
          : 'No se pudo iniciar el reconocimiento de voz.'
      );
      stopRecording();
    }
  };

  const handleSave = () => {
    if (isRecording) {
      stopRecording();
    }
    const globalChanged = globalDraft !== editorNotes;
    const chapterChanged = Boolean(
      chapterContext && chapterDraft !== (chapterContext.chapterFeedback || '')
    );

    if (globalChanged || !chapterContext) {
      onSaveEditorNotes(globalDraft);
    }
    if (chapterContext && (chapterChanged || !globalChanged)) {
      chapterContext.onSaveChapterFeedback(chapterDraft);
    }
    setSavedToast(
      driveConnected
        ? 'Feedback guardado en localStorage y sincronizado con Google Drive.'
        : 'Feedback guardado en localStorage (0 tokens consumidos).'
    );
    window.setTimeout(() => setSavedToast(null), 4000);
  };

  const isChapterTab = Boolean(chapterContext && activeScope === 'chapter');
  const currentValue = isChapterTab ? chapterDraft : globalDraft;
  const hasUnsavedGlobal = globalDraft !== editorNotes;
  const hasUnsavedChapter = Boolean(
    chapterContext && chapterDraft !== (chapterContext.chapterFeedback || '')
  );
  const hasUnsaved = hasUnsavedGlobal || hasUnsavedChapter;

  const speechSupported = Boolean(getSpeechRecognitionCtor());

  const reversedHistory = useMemo(
    () => [...feedbackHistory].reverse(),
    [feedbackHistory]
  );
  const activeGlobalHistoryCount = useMemo(
    () =>
      feedbackHistory.filter((r) => r.scope === 'global' && r.activeInSaga !== false).length,
    [feedbackHistory]
  );

  return (
    <section className="rounded-lg border border-[#2A2F3A] bg-[#121419] overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#22262E] flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#D4A359]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">{title}</h2>
            <span className="text-[11px] font-mono text-[#8A909C]">· 0 tokens</span>
          </div>
          <p className="text-xs text-[#989EA9] mt-1 leading-relaxed max-w-3xl">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Voice Dictation Button (Free Native Web Speech API es-ES) */}
          <button
            type="button"
            onClick={handleToggleVoice}
            disabled={!speechSupported}
            title={
              speechSupported
                ? isRecording
                  ? 'Detener dictado por voz'
                  : 'Dictar por voz en español (es-ES, gratis, se añade al texto actual)'
                : 'Dictado no disponible en este navegador'
            }
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isRecording
                ? 'bg-[#36131A] border-[#F43F5E] text-[#FECDD3] hover:bg-[#4A1721]'
                : 'bg-[#181C24] border-[#2E3442] text-[#EFECE4] hover:bg-[#222733]'
            }`}
          >
            {isRecording ? (
              <>
                <span className="w-2 h-2 rounded-full bg-[#F43F5E] animate-pulse" />
                <MicOff className="w-3.5 h-3.5 text-[#FB7185]" aria-hidden="true" />
                <span>Detener dictado (Grabando)</span>
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
                <span>Dictar por voz</span>
              </>
            )}
          </button>

          {/* Save Feedback Button */}
          <button
            type="button"
            onClick={handleSave}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              hasUnsaved
                ? 'bg-[#D4A359] hover:bg-[#E2B56E] text-[#0B0C0E]'
                : 'bg-[#19231E] hover:bg-[#21312A] text-[#A7F3D0] border border-[#245A40]'
            }`}
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{hasUnsaved ? 'Guardar Feedback' : 'Feedback Guardado'}</span>
          </button>
        </div>
      </div>

      {/* Optional Scope Switcher in Phase 2 (Chapter-specific vs Global Saga Directives) */}
      {chapterContext && (
        <div className="px-5 py-2.5 bg-[#0E1014] border-b border-[#1E222A] flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (isRecording) stopRecording();
                setActiveScope('chapter');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeScope === 'chapter'
                  ? 'bg-[#1F242E] text-[#F5F2EB] border border-[#D4A359]/60'
                  : 'text-[#8B919E] hover:text-[#DFDCD5] border border-transparent'
              }`}
            >
              Feedback del Capítulo {chapterContext.chapterNumber}
              {chapterDraft.trim() ? ' •' : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                if (isRecording) stopRecording();
                setActiveScope('global');
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeScope === 'global'
                  ? 'bg-[#1F242E] text-[#F5F2EB] border border-[#D4A359]/60'
                  : 'text-[#8B919E] hover:text-[#DFDCD5] border border-transparent'
              }`}
            >
              Directrices Globales de la Saga
              {globalDraft.trim() ? ' •' : ''}
            </button>
          </div>
          <span className="text-[11px] font-mono text-[#7E8490]">
            {isChapterTab
              ? `Se aplicará al regenerar el Cap. ${chapterContext.chapterNumber}`
              : 'Se aplica a todos los capítulos y futuros volúmenes'}
          </span>
        </div>
      )}

      {/* Body */}
      <div className="p-5 space-y-3 bg-[#0D0F13]">
        {/* Live Red Recording Indicator + Interim Transcript */}
        {isRecording && (
          <div
            role="status"
            className="px-3.5 py-2.5 rounded-md bg-[#2A1016] border border-[#7F1D32] flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-2 text-[#FECDD3]">
              <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E] animate-pulse shrink-0" />
              <span className="font-medium">
                Micrófono activo (es-ES) — dictando en{' '}
                {isChapterTab
                  ? `Feedback del Cap. ${chapterContext?.chapterNumber}`
                  : 'Directrices Globales'}
                . El texto se añade al final sin borrar nada.
              </span>
            </div>
            {interimTranscript && (
              <span className="text-[#FDA4AF] italic truncate max-w-md">
                «{interimTranscript}…»
              </span>
            )}
          </div>
        )}

        {voiceError && (
          <div className="px-3.5 py-2.5 rounded-md bg-[#231216] border border-[#5E2430] text-xs text-[#F7B2BE]">
            {voiceError}
          </div>
        )}

        {savedToast && (
          <div className="px-3.5 py-2 rounded-md bg-[#0F2119] border border-[#246646] text-xs text-[#A7F3D0] flex items-center gap-2">
            <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{savedToast}</span>
          </div>
        )}

        <textarea
          value={currentValue}
          onChange={(e) => {
            const val = e.target.value;
            if (isChapterTab && chapterContext) {
              setChapterDraft(val);
              chapterContext.onChangeChapterFeedback(val);
            } else {
              setGlobalDraft(val);
              onChangeEditorNotes?.(val);
            }
          }}
          rows={5}
          placeholder={
            isChapterTab && chapterContext
              ? `Ej.: «En este Capítulo ${chapterContext.chapterNumber} quiero que el diálogo entre Claire y Zoe sea más irónico, que se note la lluvia en Back Bay y que el final deje más tensión contenida antes de cortar...»`
              : 'Ej.: «Quiero diálogos más rápidos y naturales, menos metáforas repetidas sobre la lluvia, más humor autocrítico en Claire y que las escenas cotidianas con Zoe y Maya respiren espontaneidad. Mantén siempre a Hannah humana y respetuosa.»'
          }
          className="w-full p-3.5 rounded-[14px] bg-white/85 border border-slate-300/75 text-[#0f172a] placeholder-[#64748b] text-sm leading-relaxed focus:outline-none focus:border-[#0ea5e9] resize-y"
        />

        {/* Footer metadata & custom workflow actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-[11px] font-mono text-[#7C828E]">
            {globalDraft.trim()
              ? `Nuevo feedback en caja (${globalDraft.trim().length} car.)`
              : activeGlobalHistoryCount > 0
                ? 'Caja limpia para nuevo feedback'
                : 'Sin directrices globales todavía'}
            {chapterContext && chapterDraft.trim()
              ? ` · Feedback Cap. ${chapterContext.chapterNumber} (${chapterDraft.trim().length} car.)`
              : ''}
            {activeGlobalHistoryCount > 0
              ? ` · ${activeGlobalHistoryCount} feedback(s) ya guardado(s) y activo(s) en Libros 1–3`
              : ''}
          </p>

          {footerActions && (
            <div className="flex flex-wrap items-center gap-2.5">{footerActions}</div>
          )}
        </div>

        {/* Collapsible Permanent Project Feedback Archive (Books 1, 2 & 3) */}
        {reversedHistory.length > 0 && (
          <div className="mt-2 rounded-md border border-[#222731] bg-[#0B0D11] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#12151C] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 text-xs">
                <History className="w-3.5 h-3.5 text-[#D4A359] shrink-0" aria-hidden="true" />
                <span className="font-medium text-[#E4E0D7]">
                  Historial permanente de feedback del proyecto ({reversedHistory.length})
                </span>
                <span className="text-[11px] font-mono text-[#888E9B]">
                  · {activeGlobalHistoryCount} regla(s) global(es) activas en Libros 1–3
                </span>
              </div>
              {showHistory ? (
                <ChevronUp className="w-4 h-4 text-[#888E9B] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#888E9B] shrink-0" aria-hidden="true" />
              )}
            </button>

            {showHistory && (
              <div className="border-t border-[#1D222B] divide-y divide-[#181C24] max-h-72 overflow-y-auto">
                {reversedHistory.map((rec) => {
                  const isGlobal = rec.scope === 'global';
                  const isActiveGlobal = isGlobal && rec.activeInSaga !== false;
                  const isCurrentBook = activeBookNumber === rec.bookNumber;
                  return (
                    <div
                      key={rec.id}
                      className="px-3.5 py-3 flex flex-col gap-1.5 text-xs bg-[#0B0D11]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 rounded border ${
                              isGlobal
                                ? 'border-[#D4A359]/45 bg-[#1B160E] text-[#E5BD76]'
                                : 'border-[#334155] bg-[#111827] text-[#93C5FD]'
                            }`}
                          >
                            {isGlobal
                              ? 'Global · Libros 1–3'
                              : `Libro ${rec.bookNumber} · Cap. ${rec.chapterNumber ?? '—'}`}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded border ${
                              isCurrentBook
                                ? 'border-[#2B3340] bg-[#161A22] text-[#D7DBE3]'
                                : 'border-[#232833] bg-[#11141A] text-[#8A919E]'
                            }`}
                          >
                            Origen: Libro {rec.bookNumber}
                          </span>
                          {rec.revisionNumber !== undefined && (
                            <span className="px-1.5 py-0.5 rounded border border-[#1E4B37] bg-[#0F1E17] text-[#6EE7B7]">
                              Aplicado · Rev. #{rec.revisionNumber}
                            </span>
                          )}
                          <span className="text-[#7B818E] tabular-nums">
                            {formatFeedbackDate(rec.appliedAt || rec.savedAt)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isGlobal && onToggleFeedbackHistoryActive && (
                            <button
                              type="button"
                              onClick={() => onToggleFeedbackHistoryActive(rec.id)}
                              className={`px-2 py-0.5 text-[10px] font-mono rounded border transition-colors cursor-pointer ${
                                isActiveGlobal
                                  ? 'border-[#1F563D] bg-[#0F2119] text-[#86EFAC] hover:bg-[#142D22]'
                                  : 'border-[#2C313C] bg-[#161920] text-[#8A909C] hover:text-[#E2DFD7]'
                              }`}
                            >
                              {isActiveGlobal ? 'Activo en saga' : 'Pausado'}
                            </button>
                          )}
                          {onDeleteFeedbackHistoryEntry && (
                            <button
                              type="button"
                              onClick={() => onDeleteFeedbackHistoryEntry(rec.id)}
                              title="Eliminar esta entrada del historial"
                              className="p-1 text-[#787E8A] hover:text-[#FCA5A5] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      <p
                        className={`text-xs leading-relaxed whitespace-pre-wrap ${
                          isGlobal && !isActiveGlobal
                            ? 'text-[#6D7380] line-through'
                            : 'text-[#D8D4CB]'
                        }`}
                      >
                        {rec.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
