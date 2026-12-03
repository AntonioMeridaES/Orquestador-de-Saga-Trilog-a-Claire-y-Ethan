import React, { useState } from 'react';
import { ArrowRight, BookCheck, Download, FileDown, Globe, Loader2 } from 'lucide-react';
import { LANGUAGES, TARGET_LANGUAGES } from '../data/defaultBible';
import type {
  BookNumber,
  BookState,
  LanguageCode,
  ParallelCharacterSeed,
  TargetLanguageCode,
  VolumeChronicle,
} from '../types/saga';
import { estimateActionCostEur } from '../utils/costEstimator';
import { exportPhase3FinalBookDocx } from '../utils/docxExport';
import { exportPhase3FinalBookPdf } from '../utils/pdfExport';
import {
  compileBookManuscript,
  downloadBookManuscript,
  downloadVolumeClosureFile,
} from '../utils/storage';
import { runDualExport } from '../utils/typography';
import { CostOkBadge } from './CostOkBadge';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ExportAndCloseViewProps {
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
}

export const ExportAndCloseView: React.FC<ExportAndCloseViewProps> = ({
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
}) => {
  const [exportingLang, setExportingLang] = useState<LanguageCode | null>(null);
  const draftedEsCount = book.chapters.filter((c) => Boolean(c.versions.ES)).length;
  const nextBookNumber = book.bookNumber < 3 ? ((book.bookNumber + 1) as BookNumber) : null;
  const closureSeeds =
    chronicle && chronicle.parallelCharactersIndex.length > 0
      ? chronicle.parallelCharactersIndex
      : bookSeeds;

  const handleExportPdfAndWord = async (langCode: LanguageCode) => {
    if (exportingLang) return;
    setExportingLang(langCode);
    try {
      await runDualExport(
        () => exportPhase3FinalBookPdf(book, langCode),
        () => exportPhase3FinalBookDocx(book, langCode)
      );
    } finally {
      setExportingLang(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-6 border-b border-[#22262E]">
        <p className="text-xs font-mono text-[#D4A359]">
          Entrega Multilingüe y Transición Inter-Volumen · Libro {book.bookNumber}
        </p>
        <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#F5F2EB] mt-1">
          {book.title}
        </h1>
        <p className="text-sm text-[#9A9FA9] mt-1.5 max-w-2xl leading-relaxed">
          Compila y descarga el manuscrito completo por idioma en{' '}
          <span className="font-mono text-xs text-[#DFDCD5]">PDF + Word (.docx)</span>,{' '}
          <span className="font-mono text-xs text-[#DFDCD5]">.md</span> y{' '}
          <span className="font-mono text-xs text-[#DFDCD5]">.txt</span>, o invoca al Agente 5 para
          cerrar el volumen con su Crónica Consolidada y el Índice de Personajes Paralelos y Easter
          Eggs.
        </p>
      </div>

      {/* 6-Language Export Table */}
      <section className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#22262E] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">
              Ediciones Internacionales del Libro {book.bookNumber}
            </h2>
            <p className="text-xs text-[#8D939E] mt-0.5 tabular-nums">
              Capítulos en escaleta: {book.chapters.length} · Maestros ES redactados: {draftedEsCount}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#22262E] bg-[#0E1014] text-[11px] font-mono text-[#8A909C]">
                <th className="py-3 px-5 font-medium">Idioma</th>
                <th className="py-3 px-5 font-medium">Estándar de mercado</th>
                <th className="py-3 px-5 font-medium text-right">Capítulos</th>
                <th className="py-3 px-5 font-medium text-right">Palabras</th>
                <th className="py-3 px-5 font-medium text-right">Acciones de Entrega</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C2027] text-xs">
              {LANGUAGES.map((lang) => {
                const compiled = compileBookManuscript(book, lang.code as LanguageCode, 'md');
                const missingVsEs =
                  lang.code !== 'ES' ? Math.max(0, draftedEsCount - compiled.chaptersIncluded) : 0;

                return (
                  <tr key={lang.code} className="hover:bg-[#161920]/70 transition-colors">
                    <td className="py-3.5 px-5">
                      <span className="font-mono text-[#D4A359] mr-2">{lang.code}</span>
                      <span className="font-medium text-[#F4F1EA]">{lang.name}</span>
                    </td>
                    <td className="py-3.5 px-5 text-[#9DA3AF]">{lang.marketNote}</td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#DFDCD5]">
                      {compiled.chaptersIncluded}/{book.chapters.length || book.targetChapterCount}
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#B6B9C0]">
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
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#D4A359] border border-[#D4A359]/40 hover:bg-[#D4A359]/10 disabled:opacity-40 rounded transition-colors whitespace-nowrap cursor-pointer"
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
                          onClick={() => void handleExportPdfAndWord(lang.code as LanguageCode)}
                          title="Descargar PDF Unicode (« » y —) + Word .docx editable (Word / Google Docs / KDP)"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-[#F5F2EB] bg-[#1D222B] hover:bg-[#272D39] border border-[#D4A359]/50 disabled:opacity-40 rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {exportingLang === lang.code ? (
                            <Loader2 className="w-3 h-3 text-[#D4A359] animate-spin" aria-hidden="true" />
                          ) : (
                            <FileDown className="w-3 h-3 text-[#D4A359]" aria-hidden="true" />
                          )}
                          <span>PDF + Word</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0}
                          onClick={() => downloadBookManuscript(book, lang.code, 'md')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-[#E8E6E1] bg-[#181B22] hover:bg-[#232833] border border-[#2C313D] disabled:opacity-40 rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          <span>.md</span>
                        </button>
                        <button
                          type="button"
                          disabled={compiled.chaptersIncluded === 0}
                          onClick={() => downloadBookManuscript(book, lang.code, 'txt')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-[#E8E6E1] bg-[#181B22] hover:bg-[#232833] border border-[#2C313D] disabled:opacity-40 rounded transition-colors whitespace-nowrap cursor-pointer"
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

      {/* Agent 5: Saga Transition Bridge + Parallel Characters Closure Index */}
      <section className="p-6 rounded-lg border border-[#262B35] bg-[#121418] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#1E222A]">
          <div>
            <p className="text-xs font-mono text-[#D4A359]">
              Agente 5 · Puente de Transición de Saga · thinkingLevel: medium
            </p>
            <h2 className="font-editorial text-xl font-semibold text-[#F5F2EB] mt-1">
              Cierre del Libro {book.bookNumber}, Crónica Consolidada e Índice de Universo Compartido
            </h2>
            <p className="text-xs text-[#9DA3AF] mt-1.5 max-w-2xl leading-relaxed">
              Sintetiza hechos, edades actualizadas de Zoe y Maya, desgaste Ethan–Hannah, cabos abiertos y el{' '}
              <span className="text-[#EFECE4]">Índice de Personajes Paralelos y Easter Eggs</span> para{' '}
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
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#34D399] hover:bg-[#4BE0AA] rounded-md transition-colors whitespace-nowrap cursor-pointer"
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
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded bg-[#0E1014] border border-[#22262E]">
              <p className="text-xs text-[#CFCBC2]">
                Archivo de cierre del Libro {book.bookNumber} (incluye Crónica Consolidada + Índice de Personajes Paralelos y Easter Eggs)
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadVolumeClosureFile(chronicle, bookSeeds, 'md')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E8E6E1] bg-[#181B22] hover:bg-[#232833] border border-[#2C313D] rounded transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Archivo de Cierre .md</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadVolumeClosureFile(chronicle, bookSeeds, 'txt')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E8E6E1] bg-[#181B22] hover:bg-[#232833] border border-[#2C313D] rounded transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Archivo de Cierre .txt</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3.5 rounded bg-[#0D0F13] border border-[#1E222A]">
                <p className="font-mono text-[11px] text-[#848A96]">Zoe al cierre</p>
                <p className="text-[#EFECE4] mt-1 font-medium">{chronicle.zoeAgeEnd}</p>
              </div>
              <div className="p-3.5 rounded bg-[#0D0F13] border border-[#1E222A]">
                <p className="font-mono text-[11px] text-[#848A96]">Maya al cierre</p>
                <p className="text-[#EFECE4] mt-1 font-medium">{chronicle.mayaAgeEnd}</p>
              </div>
              <div className="p-3.5 rounded bg-[#0D0F13] border border-[#1E222A]">
                <p className="font-mono text-[11px] text-[#848A96]">Estado Ethan – Hannah</p>
                <p className="text-[#EFECE4] mt-1 font-medium">{chronicle.ethanHannahStatus}</p>
              </div>
            </div>

            {chronicle.openThreads.length > 0 && (
              <div className="p-4 rounded bg-[#0D0F13] border border-[#1E222A]">
                <p className="font-mono text-[11px] text-[#D4A359] mb-2">
                  Cabos abiertos inyectados al siguiente volumen
                </p>
                <ul className="list-disc pl-4 space-y-1 text-xs text-[#C6C9D1]">
                  {chronicle.openThreads.map((t, idx) => (
                    <li key={idx}>{t}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Índice de Personajes Paralelos y Easter Eggs en el cierre del libro */}
            <div className="p-5 rounded bg-[#0D0F13] border border-[#22262E] space-y-3">
              <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[#1C2027]">
                <h3 className="font-editorial text-base font-semibold text-[#F5F2EB]">
                  Índice de Personajes Paralelos y Easter Eggs (Libro {book.bookNumber})
                </h3>
                <span className="text-[11px] font-mono text-[#848A96] tabular-nums">
                  {closureSeeds.length} registros listos para novelas independientes
                </span>
              </div>

              {closureSeeds.length === 0 ? (
                <p className="text-xs text-[#8D939E]">
                  No se registraron personajes paralelos en este cierre. Regenera el cierre para extraerlos.
                </p>
              ) : (
                <div className="divide-y divide-[#1A1E25]">
                  {closureSeeds.map((seed) => (
                    <div key={seed.id} className="py-3 first:pt-1 last:pb-0 text-xs space-y-1">
                      <p className="font-semibold text-[#EFECE4]">
                        {seed.name}{' '}
                        <span className="font-normal text-[#969CA8]">— {seed.roleInDailyLife}</span>
                      </p>
                      <p className="text-[#B6B9C0]">
                        <span className="font-mono text-[11px] text-[#D4A359]">Apariciones:</span>{' '}
                        {seed.appearances
                          .map((a) => `Libro ${a.bookNumber} (${a.chapterRef}): ${a.sceneContext}`)
                          .join(' | ')}
                      </p>
                      {seed.easterEggs.length > 0 && (
                        <p className="text-[#A5AAB5]">
                          <span className="font-mono text-[11px] text-[#8E94A0]">Easter eggs:</span>{' '}
                          {seed.easterEggs.join(' · ')}
                        </p>
                      )}
                      <p className="text-[#D8F3E5]">
                        <span className="font-mono text-[11px] text-[#34D399]">
                          Gancho novela independiente:
                        </span>{' '}
                        {seed.spinOffHook}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded bg-[#0D0F13] border border-[#1E222A]">
              <MarkdownRenderer content={chronicle.chronicleMarkdown} variant="compact" />
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#8D939E]">
            Aún no se ha generado el Archivo de Cierre ni la Crónica Consolidada para el Libro{' '}
            {book.bookNumber}. Necesitas al menos la Escaleta generada (idealmente tras redactar los
            capítulos del libro).
          </p>
        )}
      </section>
    </div>
  );
};
