import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  FileDown,
  Loader2,
  Lock,
  Save,
  Sparkles,
} from 'lucide-react';
import { LANGUAGES } from '../data/defaultBible';
import type { BookAssemblyData, BookState, LanguageCode } from '../types/saga';
import { estimateActionCostEur } from '../utils/costEstimator';
import { exportPhase3FinalBookDocx } from '../utils/docxExport';
import { exportPhase3FinalBookPdf } from '../utils/pdfExport';
import {
  compileUnifiedBookPublication,
  createDefaultBookAssembly,
  downloadUnifiedBookPublication,
  getBookValidationStats,
} from '../utils/storage';
import { runDualExport } from '../utils/typography';
import { CostOkBadge } from './CostOkBadge';

interface Phase3AssemblyViewProps {
  book: BookState;
  isBusy: boolean;
  bibleChars?: number;
  remainingEur: number;
  apiKeyReady: boolean;
  onGoToPhase2: () => void;
  onSaveAssembly: (assembly: BookAssemblyData) => void;
  onGenerateAssemblyDraft: (currentAssembly: BookAssemblyData) => Promise<void>;
}

export const Phase3AssemblyView: React.FC<Phase3AssemblyViewProps> = ({
  book,
  isBusy,
  bibleChars = 9000,
  remainingEur,
  apiKeyReady,
  onGoToPhase2,
  onSaveAssembly,
  onGenerateAssemblyDraft,
}) => {
  const stats = useMemo(() => getBookValidationStats(book), [book]);
  const [selectedLang, setSelectedLang] = useState<LanguageCode>('ES');
  const [form, setForm] = useState<BookAssemblyData>(() => ({
    ...createDefaultBookAssembly(book),
    ...(book.assembly || {}),
  }));
  const [notice, setNotice] = useState<string | null>(null);
  const [isExportingFinal, setIsExportingFinal] = useState(false);

  useEffect(() => {
    setForm({
      ...createDefaultBookAssembly(book),
      ...(book.assembly || {}),
    });
  }, [book.bookNumber, book.assembly]);

  const sortedChapters = useMemo(
    () => [...book.chapters].sort((a, b) => a.number - b.number),
    [book.chapters]
  );

  // Strict Phase 3 Gate: requires ALL chapters of the book human-validated in Phase 2
  if (!stats.allValidated) {
    const pct = stats.total > 0 ? Math.round((stats.validated / stats.total) * 100) : 0;
    return (
      <div className="py-16 px-6 rounded-lg border border-[#252A33] bg-[#121418] text-center max-w-xl mx-auto my-8 space-y-5">
        <Lock className="w-7 h-7 text-[#D4A359] mx-auto" aria-hidden="true" />
        <div className="space-y-2">
          <p className="text-xs font-mono text-[#D4A359]">
            Fase 3 · Ensamblaje Final · Libro {book.bookNumber}
          </p>
          <h1 className="font-editorial text-2xl font-semibold text-[#F5F2EB]">
            Ensamblaje Final bloqueado hasta validar los {stats.total || book.targetChapterCount} capítulos
          </h1>
          <p className="text-sm text-[#9EA4B0] leading-relaxed">
            Para configurar la portada, página de créditos, dedicatoria, prólogo, índice y epílogo y exportar el libro completo unificado, debes validar manualmente cada capítulo en Fase 2.
          </p>
        </div>

        <div className="space-y-2 max-w-sm mx-auto">
          <div className="h-2 w-full rounded-full bg-[#1C2029] overflow-hidden">
            <div
              className="h-full bg-[#34D399] transition-all"
              style={{ width: `${Math.max(2, pct)}%` }}
            />
          </div>
          <p className="text-xs font-mono text-[#C2C6CE] tabular-nums">
            Capítulos validados: {stats.validated}/{stats.total || book.targetChapterCount} ({pct}%)
          </p>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={onGoToPhase2}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors cursor-pointer"
          >
            <span>Ir a Fase 2 · Producción (Capítulo {stats.nextUnlockedChapter})</span>
          </button>
        </div>
      </div>
    );
  }

  const bookWithDraft: BookState = {
    ...book,
    assembly: form,
  };

  const previewStats = compileUnifiedBookPublication(bookWithDraft, selectedLang, 'md');
  const estimatedPages = Math.max(1, Math.round(previewStats.totalWords / 260));

  const updateField = <K extends keyof BookAssemblyData>(key: K, value: BookAssemblyData[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    const updated: BookAssemblyData = {
      ...form,
      updatedAt: new Date().toISOString(),
    };
    onSaveAssembly(updated);
    setNotice('Ensamblaje final guardado en localStorage y sincronizado.');
    window.setTimeout(() => setNotice(null), 4000);
  };

  const handleExportPdf = async () => {
    if (isExportingFinal) return;
    setIsExportingFinal(true);
    try {
      onSaveAssembly({ ...form, updatedAt: new Date().toISOString() });
      await runDualExport(
        () => exportPhase3FinalBookPdf(bookWithDraft, selectedLang),
        () => exportPhase3FinalBookDocx(bookWithDraft, selectedLang)
      );
      setNotice(
        `Libro unificado (${selectedLang}) descargado en PDF Unicode (« » y —) + Word .docx listo para Word, Google Docs y Amazon KDP (${previewStats.chaptersIncluded} capítulos).`
      );
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : 'Error al generar el PDF y Word (.docx) finales.'
      );
    } finally {
      setIsExportingFinal(false);
    }
  };

  const handleExportFile = (format: 'md' | 'txt') => {
    onSaveAssembly({ ...form, updatedAt: new Date().toISOString() });
    downloadUnifiedBookPublication(bookWithDraft, selectedLang, format);
    setNotice(
      `Libro unificado (${selectedLang}) exportado en formato .${format.toUpperCase()} (${previewStats.totalWords.toLocaleString('es-ES')} palabras).`
    );
  };

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#22262E]">
        <div>
          <p className="text-xs font-mono text-[#34D399]">
            Fase 3 Desbloqueada · Libro {book.bookNumber} · {stats.validated}/{stats.total} Capítulos Validados
          </p>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#F5F2EB] mt-1">
            Ensamblaje Final para Publicación
          </h1>
          <p className="text-sm text-[#9A9FA9] mt-1.5 max-w-2xl leading-relaxed">
            Configura portada, créditos, dedicatoria, prólogo, índice automático y epílogo, y exporta el volumen completo unificado en PDF Unicode + Word (.docx para Word/Google Docs/KDP), Markdown o Texto plano.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => onGenerateAssemblyDraft(form)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#EFECE4] bg-[#181B22] hover:bg-[#222733] border border-[#2E3442] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D4A359]" aria-hidden="true" />
            <span>Generar borrador editorial (IA)</span>
            <CostOkBadge
              estimatedEur={estimateActionCostEur('phase3-frontmatter', { bibleChars })}
              remainingEur={remainingEur}
              apiKeyReady={apiKeyReady}
              tone="onDark"
            />
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Guardar Ensamblaje</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 rounded-md bg-[#0F2119] border border-[#246646] text-xs text-[#A7F3D0] flex items-center justify-between gap-4">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="underline text-[11px] cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Unified Publication Export Bar */}
      <section className="p-5 rounded-lg border border-[#254736] bg-[#0F1A15] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#34D399]" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">
              Exportar Libro Completo Unificado ({selectedLang})
            </h2>
          </div>
          <p className="text-xs font-mono text-[#A6D8BE] tabular-nums">
            {previewStats.chaptersIncluded}/{sortedChapters.length} capítulos incluidos ·{' '}
            {previewStats.totalWords.toLocaleString('es-ES')} palabras (~{estimatedPages} páginas editoriales)
          </p>
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {LANGUAGES.map((lang) => {
              const count = sortedChapters.filter((c) => Boolean(c.versions[lang.code]?.text?.trim())).length;
              const isSel = selectedLang === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => setSelectedLang(lang.code)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono rounded border transition-colors cursor-pointer ${
                    isSel
                      ? 'bg-[#173226] border-[#34D399]/70 text-[#E6FAF0]'
                      : 'bg-[#0C1410] border-[#1E362A] text-[#8EB8A2] hover:text-[#D5F2E3]'
                  }`}
                >
                  <span>{lang.code}</span>
                  <span className="text-[10px] opacity-80">
                    {count}/{sortedChapters.length}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={previewStats.chaptersIncluded === 0 || isBusy || isExportingFinal}
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#07150E] bg-[#34D399] hover:bg-[#4AE0A9] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {isExportingFinal ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <FileDown className="w-4 h-4" aria-hidden="true" />
            )}
            <span>
              {isExportingFinal ? 'Generando PDF + Word…' : 'Exportar Libro Final (PDF + Word)'}
            </span>
          </button>
          <button
            type="button"
            disabled={previewStats.chaptersIncluded === 0 || isBusy}
            onClick={() => handleExportFile('md')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#EFECE4] bg-[#16221C] hover:bg-[#1E2E26] border border-[#2C4E3D] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar .MD</span>
          </button>
          <button
            type="button"
            disabled={previewStats.chaptersIncluded === 0 || isBusy}
            onClick={() => handleExportFile('txt')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#EFECE4] bg-[#16221C] hover:bg-[#1E2E26] border border-[#2C4E3D] disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar .TXT</span>
          </button>
        </div>
      </section>

      {/* Main Editor Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Editorial Frontmatter & Epilogue Form */}
        <div className="lg:col-span-8 space-y-5">
          {/* 1. Portada / Carátula */}
          <section className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-4">
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB] border-b border-[#1F232B] pb-2.5">
              1. Portada / Carátula
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A6ACB8]">Título de portada</span>
                <input
                  type="text"
                  value={form.coverTitle}
                  onChange={(e) => updateField('coverTitle', e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] focus:outline-none focus:border-[#D4A359]/70"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A6ACB8]">Nombre del autor / autora</span>
                <input
                  type="text"
                  value={form.authorName}
                  onChange={(e) => updateField('authorName', e.target.value)}
                  placeholder="Tu nombre o seudónimo editorial"
                  className="w-full px-3 py-2 text-sm rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] placeholder-[#606672] focus:outline-none focus:border-[#D4A359]/70"
                />
              </label>
              <label className="block space-y-1.5 md:col-span-2">
                <span className="text-xs text-[#A6ACB8]">Subtítulo</span>
                <input
                  type="text"
                  value={form.coverSubtitle}
                  onChange={(e) => updateField('coverSubtitle', e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] focus:outline-none focus:border-[#D4A359]/70"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A6ACB8]">Etiqueta de serie / colección</span>
                <input
                  type="text"
                  value={form.seriesLabel}
                  onChange={(e) => updateField('seriesLabel', e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] focus:outline-none focus:border-[#D4A359]/70"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#A6ACB8]">Frase destacada (tagline)</span>
                <input
                  type="text"
                  value={form.tagline}
                  onChange={(e) => updateField('tagline', e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] focus:outline-none focus:border-[#D4A359]/70"
                />
              </label>
            </div>
          </section>

          {/* 2. Página de Créditos & 3. Dedicatoria */}
          <section className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-4">
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB] border-b border-[#1F232B] pb-2.5">
              2. Página de Créditos y Dedicatoria
            </h2>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A6ACB8]">Página de Créditos (ISBN, copyright, edición)</span>
              <textarea
                rows={5}
                value={form.creditsPage}
                onChange={(e) => updateField('creditsPage', e.target.value)}
                className="w-full p-3 text-xs font-mono leading-relaxed rounded bg-[#0A0C0F] border border-[#252A34] text-[#DFDCD5] focus:outline-none focus:border-[#D4A359]/70"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A6ACB8]">Dedicatoria</span>
              <textarea
                rows={3}
                value={form.dedication}
                onChange={(e) => updateField('dedication', e.target.value)}
                placeholder="Para quienes supieron esperar a que saliera el sol..."
                className="w-full p-3 text-sm italic leading-relaxed rounded bg-[#0A0C0F] border border-[#252A34] text-[#F5F2EB] placeholder-[#606672] focus:outline-none focus:border-[#D4A359]/70"
              />
            </label>
          </section>

          {/* 4. Introducción / Prólogo */}
          <section className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-3">
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB] border-b border-[#1F232B] pb-2.5">
              3. Introducción / Prólogo
            </h2>
            <textarea
              rows={7}
              value={form.prologue}
              onChange={(e) => updateField('prologue', e.target.value)}
              placeholder="Redacta aquí la introducción o prólogo del volumen..."
              className="w-full p-3.5 text-sm leading-relaxed rounded bg-[#0A0C0F] border border-[#252A34] text-[#EAE7DF] placeholder-[#606672] focus:outline-none focus:border-[#D4A359]/70"
            />
          </section>

          {/* 5. Despedida / Epílogo Final y Nota del Autor */}
          <section className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-4">
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB] border-b border-[#1F232B] pb-2.5">
              4. Despedida / Epílogo Final y Nota del Autor
            </h2>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A6ACB8]">Epílogo narrativo</span>
              <textarea
                rows={7}
                value={form.epilogue}
                onChange={(e) => updateField('epilogue', e.target.value)}
                placeholder="Escribe aquí el epílogo de cierre del libro..."
                className="w-full p-3.5 text-sm leading-relaxed rounded bg-[#0A0C0F] border border-[#252A34] text-[#EAE7DF] placeholder-[#606672] focus:outline-none focus:border-[#D4A359]/70"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#A6ACB8]">Nota de despedida / Agradecimientos del autor</span>
              <textarea
                rows={5}
                value={form.authorNote}
                onChange={(e) => updateField('authorNote', e.target.value)}
                placeholder="Palabras finales para tus lectores, agradecimientos y avance del siguiente libro de la trilogía..."
                className="w-full p-3.5 text-sm leading-relaxed rounded bg-[#0A0C0F] border border-[#252A34] text-[#EAE7DF] placeholder-[#606672] focus:outline-none focus:border-[#D4A359]/70"
              />
            </label>
          </section>
        </div>

        {/* Right: Cover Mockup Preview + Auto-Populated Chapter Index */}
        <div className="lg:col-span-4 space-y-5">
          {/* Editorial Cover Preview */}
          <section className="p-6 rounded-lg border border-[#322C21] bg-gradient-to-b from-[#171512] to-[#0E0F13] text-center space-y-5">
            <p className="text-[10px] font-mono tracking-[0.22em] text-[#D4A359] uppercase">
              {form.seriesLabel || `TRILOGÍA «CLAIRE Y ETHAN» · LIBRO ${book.bookNumber}`}
            </p>
            <div className="w-12 h-[1px] bg-[#D4A359]/60 mx-auto" />
            <div className="space-y-2 py-4">
              <h3 className="font-editorial text-2xl font-semibold text-[#F5F2EB] leading-snug">
                {form.coverTitle || book.title}
              </h3>
              {form.coverSubtitle && (
                <p className="text-xs italic text-[#B3B6BE] leading-relaxed">{form.coverSubtitle}</p>
              )}
            </div>
            {form.tagline && (
              <p className="text-[11px] text-[#D4A359]/90 font-editorial italic">{form.tagline}</p>
            )}
            <div className="pt-4 border-t border-[#26231D]">
              <p className="text-xs font-medium text-[#EAE7DF]">
                {form.authorName || 'Autor / Autora'}
              </p>
              <p className="text-[10px] font-mono text-[#7C828E] mt-0.5">
                Edición {selectedLang} · {sortedChapters.length} capítulos
              </p>
            </div>
          </section>

          {/* Auto-populated Chapter Index */}
          <section className="rounded-lg border border-[#22262E] bg-[#121418] overflow-hidden">
            <div className="px-4 py-3.5 border-b border-[#22262E] space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#F5F2EB]">
                  Índice de Capítulos ({sortedChapters.length})
                </h2>
                <span className="text-[11px] font-mono text-[#34D399] inline-flex items-center gap-1">
                  <Check className="w-3 h-3" aria-hidden="true" />
                  100% validados
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#A6ACB8]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.includeChapterIndex}
                    onChange={(e) => updateField('includeChapterIndex', e.target.checked)}
                    className="accent-[#D4A359]"
                  />
                  <span>Incluir índice</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.includePovInIndex}
                    onChange={(e) => updateField('includePovInIndex', e.target.checked)}
                    className="accent-[#D4A359]"
                  />
                  <span>Mostrar POV</span>
                </label>
              </div>
            </div>

            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#1A1E26] px-4 py-2 text-xs">
              {sortedChapters.map((ch) => {
                const version = ch.versions[selectedLang];
                const title = version?.translatedTitle || ch.title;
                return (
                  <div key={ch.number} className="py-2 flex items-baseline justify-between gap-2">
                    <span className="text-[#D8D5CE] truncate">
                      <span className="font-mono text-[#8A909C] mr-1.5">
                        {String(ch.number).padStart(2, '0')}.
                      </span>
                      {title}
                    </span>
                    {form.includePovInIndex && (
                      <span
                        className={`text-[10px] font-mono shrink-0 ${
                          ch.pov === 'Claire' ? 'text-[#E3B773]' : 'text-[#93B8E8]'
                        }`}
                      >
                        {ch.pov}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
