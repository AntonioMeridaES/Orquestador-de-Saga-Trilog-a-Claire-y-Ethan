import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookCheck,
  BookOpen,
  Copy,
  Download,
  FileDown,
  Globe,
  ImagePlus,
  Loader2,
  Printer,
} from 'lucide-react';
import { LANGUAGES, TARGET_LANGUAGES } from '../data/defaultBible';
import type {
  BookNumber,
  BookState,
  LanguageCode,
  ParallelCharacterSeed,
  TargetLanguageCode,
  VolumeChronicle,
} from '../types/saga';
import { DEFAULT_UNIVERSE_ID, type UniverseId } from '../types/universe';
import { apiFetch } from '../services/remoteAuth';

function ConceptArtThumbnail({
  src,
  alt,
}: {
  src: string;
  alt: string;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    apiFetch(src, { signal: controller.signal })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch(() => {
        if (active) setObjectUrl(null);
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src]);

  if (!objectUrl) {
    return <div className="w-full h-full bg-slate-100 animate-pulse" aria-label={alt} />;
  }

  return (
    <img
      src={objectUrl}
      alt={alt}
      className="w-full h-full object-cover"
      loading="lazy"
    />
  );
}
import { estimateActionCostEur } from '../utils/costEstimator';
import { exportPhase3FinalBookDocx } from '../utils/docxExport';
import { exportPhase3FinalBookEpub } from '../utils/epubExport';
import { exportPhase3FinalBookPdf, exportPrintPaperbackPdf } from '../utils/pdfExport';
import {
  compileBookManuscript,
  downloadBookManuscript,
  downloadVolumeClosureFile,
} from '../utils/storage';
import { runDualExport } from '../utils/typography';
import { CostOkBadge } from './CostOkBadge';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ExportAndCloseViewProps {
  universeId?: UniverseId;
  book: BookState;
  chronicle?: VolumeChronicle;
  bookSeeds: ParallelCharacterSeed[];
  isBusy: boolean;
  bibleChars?: number;
  remainingEur: number;
  apiKeyReady: boolean;
  onTranscreateMissingForLanguage: (lang: TargetLanguageCode) => void;
  onCloseBookAndPrepareNext: () => void;
  onJumpToBook: (bookNumber: BookNumber) => void;
  onSaveProjectAfterExport?: () => Promise<void> | void;
}

export const ExportAndCloseView: React.FC<ExportAndCloseViewProps> = ({
  universeId = DEFAULT_UNIVERSE_ID,
  book,
  chronicle,
  bookSeeds,
  isBusy,
  bibleChars = 9000,
  remainingEur,
  apiKeyReady,
  onTranscreateMissingForLanguage,
  onCloseBookAndPrepareNext,
  onJumpToBook,
  onSaveProjectAfterExport,
}) => {
  const [exportingLang, setExportingLang] = useState<LanguageCode | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'dual' | 'epub' | 'print6x9' | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [conceptItems, setConceptItems] = useState<
    Array<{ filename: string; bookNumber: number; prompt: string; sizeBytes: number; updatedAt: string }>
  >([]);
  const [conceptPrompt, setConceptPrompt] = useState('');
  const [conceptUploading, setConceptUploading] = useState(false);
  const [conceptNotice, setConceptNotice] = useState<string | null>(null);
  const draftedEsCount = book.chapters.filter((c) => Boolean(c.versions.ES)).length;
  const compiledByLang = useMemo(() => {
    const map = new Map<LanguageCode, ReturnType<typeof compileBookManuscript>>();
    for (const lang of LANGUAGES) {
      map.set(lang.code as LanguageCode, compileBookManuscript(book, lang.code as LanguageCode, 'md'));
    }
    return map;
  }, [book]);
  const nextBookNumber = book.bookNumber < 3 ? ((book.bookNumber + 1) as BookNumber) : null;
  const closureSeeds =
    chronicle && chronicle.parallelCharactersIndex.length > 0
      ? chronicle.parallelCharactersIndex
      : bookSeeds;

  const librosDisplayPrefix =
    universeId === DEFAULT_UNIVERSE_ID ? 'libros' : `universes/${universeId}/libros`;

  useEffect(() => {
    let cancelled = false;
    const qs =
      universeId === DEFAULT_UNIVERSE_ID
        ? `bookNumber=${book.bookNumber}`
        : `universeId=${encodeURIComponent(universeId)}&bookNumber=${book.bookNumber}`;
    apiFetch(`/api/concept-art/list?${qs}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.ok && Array.isArray(data.items)) {
          setConceptItems(data.items);
        }
      })
      .catch(() => {
        // Ignore offline/local errors
      });
    return () => {
      cancelled = true;
    };
  }, [book.bookNumber, universeId]);

  const handleExportPdfAndWord = async (langCode: LanguageCode) => {
    if (exportingLang) return;
    setExportingLang(langCode);
    setExportingFormat('dual');
    setExportNotice(null);
    try {
      await runDualExport(
        () => exportPhase3FinalBookPdf(book, langCode),
        () => exportPhase3FinalBookDocx(book, langCode)
      );
      await onSaveProjectAfterExport?.();
      setExportNotice(`Edición ${langCode} exportada en PDF + Word (.docx), espejada en ${librosDisplayPrefix}/libro-${book.bookNumber}/ y proyecto guardado.`);
    } finally {
      setExportingLang(null);
      setExportingFormat(null);
    }
  };

  const handleExportEpub = async (langCode: LanguageCode) => {
    if (exportingLang) return;
    setExportingLang(langCode);
    setExportingFormat('epub');
    setExportNotice(null);
    try {
      await exportPhase3FinalBookEpub(book, langCode);
      await onSaveProjectAfterExport?.();
      setExportNotice(`EPUB 3.0 (${langCode}) generado, espejado en ${librosDisplayPrefix}/libro-${book.bookNumber}/ y proyecto guardado.`);
    } finally {
      setExportingLang(null);
      setExportingFormat(null);
    }
  };

  const handleExportPrint6x9 = async (langCode: LanguageCode) => {
    if (exportingLang) return;
    setExportingLang(langCode);
    setExportingFormat('print6x9');
    setExportNotice(null);
    try {
      await exportPrintPaperbackPdf(book, null, langCode);
      await onSaveProjectAfterExport?.();
      setExportNotice(`PDF Print 6×9" (${langCode}) con gutter dinámico y capítulos en página impar generado, espejado en ${librosDisplayPrefix}/libro-${book.bookNumber}/ y proyecto guardado.`);
    } finally {
      setExportingLang(null);
      setExportingFormat(null);
    }
  };

  const sanitizeConceptFilename = (raw: string): string => {
    const lower = raw.trim().toLowerCase();
    const extMatch = lower.match(/\.(png|jpg|jpeg|webp)$/);
    const ext = extMatch ? extMatch[1] : 'png';
    const stem = lower
      .replace(/\.(png|jpg|jpeg|webp)$/, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^\.+/, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return `${stem || `concept-libro-${book.bookNumber}`}.${ext}`;
  };

  const handleConceptArtUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const safeName = sanitizeConceptFilename(file.name);
    setConceptUploading(true);
    setConceptNotice(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch('/api/concept-art/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          universeId,
          bookNumber: book.bookNumber,
          filename: safeName,
          base64,
          prompt: conceptPrompt.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'Error al guardar el Concept Art.');
      }
      setConceptItems((prev) => [data.item, ...prev.filter((item) => item.filename !== data.item.filename)]);
      setConceptPrompt('');
      setConceptNotice(`Guardado en ${data.path}`);
    } catch (err) {
      setConceptNotice(err instanceof Error ? err.message : 'No se pudo subir el Concept Art.');
    } finally {
      setConceptUploading(false);
    }
  };

  const promptTemplates = [
    {
      label: 'Portada Libro',
      text: `Portada editorial minimalista para «${book.title}» (Libro ${book.bookNumber}, Trilogía Claire y Ethan), ambiente invernal en Boston / lluvia en Seattle, luz cálida dorada sobre arquitectura de ladrillo, sin texto.`,
    },
    {
      label: 'Escenario Clave',
      text: `Ilustración atmosférica de Back Bay Boston al atardecer de otoño, librería independiente con ventanas iluminadas y hojas caídas, estilo cinematográfico cálido, Libro ${book.bookNumber}.`,
    },
    {
      label: 'Retrato Personaje',
      text: `Estudio visual de personaje contemporáneo para la trilogía Claire y Ethan (Libro ${book.bookNumber}), iluminación natural suave, paleta ámbar y azul pizarra.`,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="glass-card p-6 rounded-[24px] border border-white/80">
        <p className="text-xs font-mono font-semibold text-[#0ea5e9]">
          Entrega Multilingüe y Transición Inter-Volumen · Libro {book.bookNumber}
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold text-[#0f172a] mt-1">
          {book.title}
        </h1>
        <p className="text-sm text-[#475569] mt-1.5 max-w-2xl leading-relaxed">
          Compila y descarga el manuscrito completo por idioma en{' '}
          <span className="font-mono text-xs font-semibold text-[#0f172a]">EPUB 3.0</span>,{' '}
          <span className="font-mono text-xs font-semibold text-[#0f172a]">PDF Print 6×9&quot;</span>,{' '}
          <span className="font-mono text-xs font-semibold text-[#0f172a]">PDF + Word (.docx)</span>,{' '}
          <span className="font-mono text-xs font-semibold text-[#0f172a]">.md</span> y{' '}
          <span className="font-mono text-xs font-semibold text-[#0f172a]">.txt</span>, o invoca al Agente 5 para
          cerrar el volumen con su Crónica Consolidada y el Índice de Personajes Paralelos y Easter
          Eggs.
        </p>
        {exportNotice && (
          <div className="mt-3 px-4 py-2.5 rounded-[14px] bg-[#10b981]/12 border border-[#10b981]/30 text-xs text-[#047857] flex items-center justify-between gap-3">
            <span>{exportNotice}</span>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              className="underline text-[11px] font-semibold cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}
      </div>

      {/* 6-Language Export Table */}
      <section className="glass-card rounded-[24px] border border-white/80 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/70 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#0f172a]">
              Ediciones Internacionales del Libro {book.bookNumber}
            </h2>
            <p className="text-xs text-[#64748b] mt-0.5 tabular-nums">
              Capítulos en escaleta: {book.chapters.length} · Maestros ES redactados: {draftedEsCount}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/70 bg-white/50 text-[11px] font-mono text-[#64748b]">
                <th className="py-3 px-5 font-semibold">Idioma</th>
                <th className="py-3 px-5 font-semibold">Estándar de mercado</th>
                <th className="py-3 px-5 font-semibold text-right">Capítulos</th>
                <th className="py-3 px-5 font-semibold text-right">Palabras</th>
                <th className="py-3 px-5 font-semibold text-right">Acciones de Entrega</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 text-xs">
              {LANGUAGES.map((lang) => {
                const compiled = compiledByLang.get(lang.code as LanguageCode)!;
                const missingVsEs =
                  lang.code !== 'ES' ? Math.max(0, draftedEsCount - compiled.chaptersIncluded) : 0;

                return (
                  <tr key={lang.code} className="hover:bg-white/55 transition-colors">
                    <td className="py-3.5 px-5">
                      <span className="font-mono font-semibold text-[#0ea5e9] mr-2">{lang.code}</span>
                      <span className="font-semibold text-[#0f172a]">{lang.name}</span>
                    </td>
                    <td className="py-3.5 px-5 text-[#475569]">{lang.marketNote}</td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#0f172a]">
                      {compiled.chaptersIncluded}/{book.chapters.length || book.targetChapterCount}
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#475569]">
                      {compiled.totalWords.toLocaleString('es-ES')}
                    </td>
                    <td className="py-3.5 px-5">
                      <div className="flex items-center justify-end gap-2">
                        {TARGET_LANGUAGES.includes(lang.code as TargetLanguageCode) &&
                          missingVsEs > 0 && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                onTranscreateMissingForLanguage(lang.code as TargetLanguageCode)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#0284c7] bg-[#0ea5e9]/10 border border-[#0ea5e9]/35 hover:bg-[#0ea5e9]/20 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Globe className="w-3 h-3" aria-hidden="true" />
                              <span>Transcrear {missingVsEs} pend.</span>
                              <CostOkBadge
                                estimatedEur={estimateActionCostEur('export-transcreate-missing', {
                                  bibleChars,
                                  missingChapterCount: missingVsEs,
                                })}
                                remainingEur={remainingEur}
                                apiKeyReady={apiKeyReady}
                                tone="onDark"
                              />
                            </button>
                          )}

                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0 || exportingLang !== null}
                          onClick={() => void handleExportEpub(lang.code as LanguageCode)}
                          title="Descargar eBook EPUB 3.0 estándar (« » y — preservados)"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#0369a1] bg-[#0ea5e9]/12 hover:bg-[#0ea5e9]/20 border border-[#0ea5e9]/35 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {exportingLang === lang.code && exportingFormat === 'epub' ? (
                            <Loader2 className="w-3 h-3 text-[#0ea5e9] animate-spin" aria-hidden="true" />
                          ) : (
                            <BookOpen className="w-3 h-3 text-[#0ea5e9]" aria-hidden="true" />
                          )}
                          <span>EPUB 3.0</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0 || exportingLang !== null}
                          onClick={() => void handleExportPrint6x9(lang.code as LanguageCode)}
                          title="Descargar PDF listo para imprenta 6×9 pulgadas (gutter dinámico y capítulos en página impar)"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#047857] bg-[#10b981]/12 hover:bg-[#10b981]/20 border border-[#10b981]/35 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {exportingLang === lang.code && exportingFormat === 'print6x9' ? (
                            <Loader2 className="w-3 h-3 text-[#10b981] animate-spin" aria-hidden="true" />
                          ) : (
                            <Printer className="w-3 h-3 text-[#10b981]" aria-hidden="true" />
                          )}
                          <span>Print 6×9&quot;</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0 || exportingLang !== null}
                          onClick={() => void handleExportPdfAndWord(lang.code as LanguageCode)}
                          title="Descargar PDF Unicode (« » y —) + Word .docx editable (Word / Google Docs / KDP)"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#6d28d9] bg-[#8b5cf6]/12 hover:bg-[#8b5cf6]/20 border border-[#8b5cf6]/35 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {exportingLang === lang.code && exportingFormat === 'dual' ? (
                            <Loader2 className="w-3 h-3 text-[#8b5cf6] animate-spin" aria-hidden="true" />
                          ) : (
                            <FileDown className="w-3 h-3 text-[#8b5cf6]" aria-hidden="true" />
                          )}
                          <span>PDF + Word</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0}
                          onClick={() => downloadBookManuscript(book, lang.code, 'md')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#0f172a] bg-white/80 hover:bg-white border border-white/80 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          <span>.md</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0}
                          onClick={() => downloadBookManuscript(book, lang.code, 'txt')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#0f172a] bg-white/80 hover:bg-white border border-white/80 disabled:opacity-40 rounded-full transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          <span>.txt</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Concept Art & Prompt Pack Panel (Local libros/libro-N/concept-art/) */}
      <section className="glass-card p-6 rounded-[24px] border border-white/80 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/70">
          <div>
            <p className="text-xs font-mono font-semibold text-[#0ea5e9]">
              Arte Conceptual &amp; Prompt Pack · Libro {book.bookNumber}
            </p>
            <h2 className="text-xl font-bold text-[#0f172a] mt-1">
              Galería Local de Concept Art y Prompts Visuales
            </h2>
            <p className="text-xs text-[#475569] mt-1 max-w-2xl leading-relaxed">
              Guarda portadas, retratos y escenarios en{' '}
              <span className="font-mono font-semibold text-[#0f172a]">{librosDisplayPrefix}/libro-{book.bookNumber}/concept-art/</span>{' '}
              con metadatos UTF-8 y prompts reutilizables.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 rounded-full transition-all cursor-pointer shrink-0 shadow-sm">
            {conceptUploading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <ImagePlus className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{conceptUploading ? 'Guardando…' : 'Subir Imagen (.png / .jpg / .webp)'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={conceptUploading}
              onChange={(e) => void handleConceptArtUpload(e)}
              className="hidden"
            />
          </label>
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono text-[#64748b]">Plantillas de prompt:</span>
            {promptTemplates.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => setConceptPrompt(tpl.text)}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold text-[#0f172a] bg-white/80 hover:bg-white border border-white/80 rounded-full transition-colors cursor-pointer"
              >
                <Copy className="w-3 h-3 text-[#0ea5e9]" aria-hidden="true" />
                <span>{tpl.label}</span>
              </button>
            ))}
          </div>

          <textarea
            value={conceptPrompt}
            onChange={(e) => setConceptPrompt(e.target.value)}
            rows={2}
            placeholder="Describe el prompt o referencia visual antes de subir la imagen (opcional)…"
            className="w-full p-3.5 rounded-[14px] bg-white/85 border border-slate-200/80 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
          />

          {conceptNotice && (
            <p className="text-xs text-[#047857] font-mono font-semibold">{conceptNotice}</p>
          )}
        </div>

        {conceptItems.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {conceptItems.map((item) => (
              <div
                key={item.filename}
                className="rounded-[18px] border border-white/80 bg-white/70 overflow-hidden flex flex-col shadow-xs"
              >
                <div className="aspect-[16/10] bg-slate-100 overflow-hidden flex items-center justify-center">
                  <ConceptArtThumbnail
                    src={`/api/concept-art/file?${
                      universeId === DEFAULT_UNIVERSE_ID
                        ? ''
                        : `universeId=${encodeURIComponent(universeId)}&`
                    }bookNumber=${book.bookNumber}&filename=${encodeURIComponent(item.filename)}`}
                    alt={item.prompt || item.filename}
                  />
                </div>
                <div className="p-3.5 space-y-1 text-xs">
                  <p className="font-mono text-[11px] font-semibold text-[#0f172a] truncate">{item.filename}</p>
                  {item.prompt && (
                    <p className="text-[#475569] line-clamp-2 leading-relaxed">{item.prompt}</p>
                  )}
                  <p className="text-[10px] font-mono text-[#64748b]">
                    {(item.sizeBytes / 1024).toFixed(1)} KB · {item.updatedAt.slice(0, 10)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[#64748b]">
            No hay arte conceptual guardado aún para el Libro {book.bookNumber}.
          </p>
        )}
      </section>

      {/* Agent 5: Saga Transition Bridge + Parallel Characters Closure Index */}
      <section className="glass-card p-6 rounded-[24px] border border-white/80 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200/70">
          <div>
            <p className="text-xs font-mono font-semibold text-[#8b5cf6]">
              Agente 5 · Puente de Transición de Saga · thinkingLevel: medium
            </p>
            <h2 className="text-xl font-bold text-[#0f172a] mt-1">
              Cierre del Libro {book.bookNumber}, Crónica Consolidada e Índice de Universo Compartido
            </h2>
            <p className="text-xs text-[#475569] mt-1.5 max-w-2xl leading-relaxed">
              Sintetiza hechos, edades actualizadas de Zoe y Maya, desgaste Ethan–Hannah, cabos abiertos y el{' '}
              <span className="font-semibold text-[#0f172a]">Índice de Personajes Paralelos y Easter Eggs</span> para{' '}
              {nextBookNumber
                ? `inyectarlos automáticamente en el Libro ${nextBookNumber}`
                : 'el archivo maestro de cierre y futuras novelas independientes'}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isBusy || book.chapters.length === 0}
              onClick={onCloseBookAndPrepareNext}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-40 rounded-full transition-all whitespace-nowrap cursor-pointer shadow-sm"
            >
              <BookCheck className="w-4 h-4" aria-hidden="true" />
              <span>
                {chronicle
                  ? 'Regenerar Cierre y Crónica'
                  : 'Cerrar Libro Actual y Preparar Siguiente Volumen'}
              </span>
              <CostOkBadge
                estimatedEur={estimateActionCostEur('export-bridge-chronicle', { bibleChars })}
                remainingEur={remainingEur}
                apiKeyReady={apiKeyReady}
                tone="onGold"
              />
            </button>

            {chronicle && nextBookNumber && (
              <button
                type="button"
                onClick={() => onJumpToBook(nextBookNumber)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#10b981] hover:bg-[#059669] rounded-full transition-colors whitespace-nowrap cursor-pointer shadow-sm"
              >
                <span>Abrir Libro {nextBookNumber}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {chronicle ? (
          <div className="space-y-5">
            {/* Download Closure File Bar (.md / .txt including Parallel Characters Index) */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-[14px] bg-white/65 border border-white/80">
              <p className="text-xs font-medium text-[#0f172a]">
                Archivo de cierre del Libro {book.bookNumber} (incluye Crónica Consolidada + Índice de Personajes Paralelos y Easter Eggs)
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadVolumeClosureFile(chronicle, bookSeeds, 'md')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0f172a] bg-white/85 hover:bg-white border border-white/80 rounded-full transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Archivo de Cierre .md</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadVolumeClosureFile(chronicle, bookSeeds, 'txt')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0f172a] bg-white/85 hover:bg-white border border-white/80 rounded-full transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Archivo de Cierre .txt</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                <p className="font-mono text-[11px] text-[#64748b]">Zoe al cierre</p>
                <p className="text-[#0f172a] mt-1 font-semibold">{chronicle.zoeAgeEnd}</p>
              </div>
              <div className="p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                <p className="font-mono text-[11px] text-[#64748b]">Maya al cierre</p>
                <p className="text-[#0f172a] mt-1 font-semibold">{chronicle.mayaAgeEnd}</p>
              </div>
              <div className="p-3.5 rounded-[14px] bg-white/65 border border-white/80">
                <p className="font-mono text-[11px] text-[#64748b]">Estado Ethan – Hannah</p>
                <p className="text-[#0f172a] mt-1 font-semibold">{chronicle.ethanHannahStatus}</p>
              </div>
            </div>

            {chronicle.openThreads.length > 0 && (
              <div className="p-4 rounded-[14px] bg-white/65 border border-white/80">
                <p className="font-mono text-[11px] font-semibold text-[#0ea5e9] mb-2">
                  Cabos abiertos inyectados al siguiente volumen
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs text-[#475569]">
                  {chronicle.openThreads.map((t, idx) => (
                    <li key={idx}>{t}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Índice de Personajes Paralelos y Easter Eggs en el cierre del libro */}
            <div className="p-5 rounded-[18px] bg-white/65 border border-white/80 space-y-3">
              <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-200/70">
                <h3 className="text-base font-bold text-[#0f172a]">
                  Índice de Personajes Paralelos y Easter Eggs (Libro {book.bookNumber})
                </h3>
                <span className="text-[11px] font-mono text-[#64748b] tabular-nums">
                  {closureSeeds.length} registros listos para novelas independientes
                </span>
              </div>

              {closureSeeds.length === 0 ? (
                <p className="text-xs text-[#64748b]">
                  No se registraron personajes paralelos en este cierre. Regenera el cierre para extraerlos.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/60">
                  {closureSeeds.map((seed) => (
                    <div key={seed.id} className="py-3 first:pt-1 last:pb-0 text-xs space-y-1">
                      <p className="font-semibold text-[#0f172a]">
                        {seed.name}{' '}
                        <span className="font-normal text-[#64748b]">— {seed.roleInDailyLife}</span>
                      </p>
                      <p className="text-[#475569]">
                        <span className="font-mono text-[11px] font-semibold text-[#0ea5e9]">Apariciones:</span>{' '}
                        {seed.appearances
                          .map((a) => `Libro ${a.bookNumber} (${a.chapterRef}): ${a.sceneContext}`)
                          .join(' | ')}
                      </p>
                      {seed.easterEggs.length > 0 && (
                        <p className="text-[#475569]">
                          <span className="font-mono text-[11px] font-semibold text-[#64748b]">Easter eggs:</span>{' '}
                          {seed.easterEggs.join(' · ')}
                        </p>
                      )}
                      <p className="text-[#047857]">
                        <span className="font-mono text-[11px] font-semibold text-[#10b981]">
                          Gancho novela independiente:
                        </span>{' '}
                        {seed.spinOffHook}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-[18px] bg-white/65 border border-white/80">
              <MarkdownRenderer content={chronicle.chronicleMarkdown} variant="compact" />
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#64748b]">
            Aún no se ha generado el Archivo de Cierre ni la Crónica Consolidada para el Libro{' '}
            {book.bookNumber}. Necesitas al menos la Escaleta generada (idealmente tras redactar los
            capítulos del libro).
          </p>
        )}
      </section>
    </div>
  );
};
