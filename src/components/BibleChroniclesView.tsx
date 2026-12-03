import React, { useRef, useState } from 'react';
import { Download, FileUp, RotateCcw, Upload } from 'lucide-react';
import { DEFAULT_BIBLE_MARKDOWN } from '../data/defaultBible';
import type { BookNumber, ParallelCharacterSeed, SagaState, VolumeChronicle } from '../types/saga';
import { MarkdownRenderer } from './MarkdownRenderer';
import { SharedUniverseSection } from './SharedUniverseSection';

interface BibleChroniclesViewProps {
  state: SagaState;
  onUpdateBible: (newBible: string, sourceName: string) => void;
  onUpdateChronicle: (bookNumber: BookNumber, updatedText: string) => void;
  onAddManualSeed: (seed: Omit<ParallelCharacterSeed, 'id' | 'sourceAgent' | 'updatedAt'>) => void;
  onDeleteSeed: (id: string) => void;
  onExportBackup: () => void;
  onImportBackup: (rawJson: string, fileName?: string) => void;
}

export const BibleChroniclesView: React.FC<BibleChroniclesViewProps> = ({
  state,
  onUpdateBible,
  onUpdateChronicle,
  onAddManualSeed,
  onDeleteSeed,
  onExportBackup,
  onImportBackup,
}) => {
  const [bibleViewMode, setBibleViewMode] = useState<'edit' | 'preview'>('edit');
  const [uploadMode, setUploadMode] = useState<'replace' | 'append'>('replace');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const bibleFileInputRef = useRef<HTMLInputElement | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleBibleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      if (!content.trim()) {
        setFeedback({ kind: 'error', text: 'El archivo seleccionado está vacío.' });
        return;
      }
      if (uploadMode === 'replace') {
        onUpdateBible(content, file.name);
        setFeedback({ kind: 'ok', text: `Biblia reemplazada desde "${file.name}".` });
      } else {
        const merged = `${state.bible.trim()}\n\n---\n\n<!-- Adjunto ampliado desde ${file.name} -->\n\n${content.trim()}`;
        onUpdateBible(merged, `${state.bibleSourceName} + ${file.name}`);
        setFeedback({ kind: 'ok', text: `Contenido de "${file.name}" añadido a la Biblia.` });
      }
    } catch {
      setFeedback({ kind: 'error', text: 'No se pudo leer el archivo seleccionado.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleBackupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportBackup(text, file.name);
      setFeedback({ kind: 'ok', text: `Backup importado correctamente desde "${file.name}".` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Error al importar el backup JSON.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const chroniclesList = ([1, 2, 3] as BookNumber[])
    .map((num) => state.chronicles[num])
    .filter((c): c is VolumeChronicle => Boolean(c));

  const wordCount = state.bible.trim() ? state.bible.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-8">
      {/* Header & Backup Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[#22262E]">
        <div>
          <p className="text-xs font-mono text-[#D4A359] tracking-wide">
            Prefijo canónico de caché implícita
          </p>
          <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#F5F2EB] mt-1">
            Biblia, Crónicas y Semillero de Universo Compartido
          </h1>
          <p className="text-sm text-[#9A9FA9] mt-2 max-w-2xl leading-relaxed">
            Esta Biblia, las Crónicas cerradas y el Semillero de Personajes Paralelos se inyectan siempre al inicio de cada llamada a{' '}
            <span className="font-mono text-xs text-[#D5D2CA]">gemini-4-hydrogen</span> para maximizar la caché implícita de tokens y garantizar continuidad absoluta en toda la trilogía y sus futuros spin-offs.
          </p>
          <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-[#9EA4B0]">
            <a href="#biblia-maestra" className="hover:text-[#D4A359] transition-colors">
              Biblia Maestra
            </a>
            <span aria-hidden="true" className="text-[#4B505C]">
              ·
            </span>
            <a href="#cronicas-saga" className="hover:text-[#D4A359] transition-colors">
              Crónicas Consolidadas ({chroniclesList.length})
            </a>
            <span aria-hidden="true" className="text-[#4B505C]">
              ·
            </span>
            <a href="#semillero-universo" className="text-[#D4A359] hover:text-[#E5B870] transition-colors">
              Semillero de Universo Compartido ({state.sharedUniverseSeeds.length})
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={backupFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleBackupFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => backupFileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#E5E2DB] bg-[#171A20] hover:bg-[#1F232B] border border-[#2B303B] rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Importar Backup .json</span>
          </button>
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#E5E2DB] bg-[#171A20] hover:bg-[#1F232B] border border-[#2B303B] rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar Backup .json</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-md border text-xs flex items-center justify-between gap-4 ${
            feedback.kind === 'ok'
              ? 'bg-[#101F18] border-[#1F4A36] text-[#9EE6C4]'
              : 'bg-[#221216] border-[#59232E] text-[#F7A8B6]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100 cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Story Bible Editor */}
      <section id="biblia-maestra" className="bg-[#121418] border border-[#22262E] rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-[#22262E] flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-editorial text-lg font-semibold text-[#F5F2EB]">
              Biblia Argumental Maestra
            </h2>
            <p className="text-xs text-[#8D939E] mt-0.5 tabular-nums">
              Origen: {state.bibleSourceName} · {wordCount.toLocaleString('es-ES')} palabras · Guardado automático local
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Upload Mode + File Button */}
            <div className="inline-flex items-center rounded-md border border-[#2A2F3A] bg-[#0D0F12] p-0.5">
              <button
                type="button"
                onClick={() => setUploadMode('replace')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  uploadMode === 'replace'
                    ? 'bg-[#1F232C] text-[#F4F1EA]'
                    : 'text-[#848A96] hover:text-[#DFDCD5]'
                }`}
              >
                Reemplazar
              </button>
              <button
                type="button"
                onClick={() => setUploadMode('append')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  uploadMode === 'append'
                    ? 'bg-[#1F232C] text-[#F4F1EA]'
                    : 'text-[#848A96] hover:text-[#DFDCD5]'
                }`}
              >
                Ampliar
              </button>
            </div>

            <input
              ref={bibleFileInputRef}
              type="file"
              accept=".md,.txt,text/markdown,text/plain"
              onChange={handleBibleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => bibleFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#0B0C0E] bg-[#D4A359] hover:bg-[#E2B56E] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Subir/Adjuntar archivo Biblia (.md / .txt)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onUpdateBible(DEFAULT_BIBLE_MARKDOWN, 'biblia_argumental_claire_y_ethan.md (Precargada)');
                setFeedback({ kind: 'ok', text: 'Se restauró la Biblia Maestra «Claire y Ethan» precargada.' });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#A8AEB8] hover:text-[#F4F1EA] border border-[#2A2F3A] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Restaurar</span>
            </button>

            <div className="inline-flex items-center rounded-md border border-[#2A2F3A] bg-[#0D0F12] p-0.5">
              <button
                type="button"
                onClick={() => setBibleViewMode('edit')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  bibleViewMode === 'edit'
                    ? 'bg-[#1F232C] text-[#F4F1EA]'
                    : 'text-[#848A96] hover:text-[#DFDCD5]'
                }`}
              >
                Editar
              </button>
              <button
                type="button"
                onClick={() => setBibleViewMode('preview')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  bibleViewMode === 'preview'
                    ? 'bg-[#1F232C] text-[#F4F1EA]'
                    : 'text-[#848A96] hover:text-[#DFDCD5]'
                }`}
              >
                Vista lectura
              </button>
            </div>
          </div>
        </div>

        {bibleViewMode === 'edit' ? (
          <textarea
            value={state.bible}
            onChange={(e) => onUpdateBible(e.target.value, state.bibleSourceName)}
            rows={20}
            spellCheck={false}
            className="w-full p-5 bg-[#0E1014] text-[#DFDCD5] font-mono text-[13px] leading-relaxed focus:outline-none resize-y"
            aria-label="Editor de Biblia Argumental"
          />
        ) : (
          <div className="p-6 max-h-[540px] overflow-y-auto bg-[#0E1014]">
            <MarkdownRenderer content={state.bible} variant="prose" />
          </div>
        )}
      </section>

      {/* Consolidated Inter-Volume Chronicles (Agent 5) */}
      <section id="cronicas-saga" className="space-y-4">
        <div>
          <h2 className="font-editorial text-xl font-semibold text-[#F5F2EB]">
            Crónicas Consolidadas de Saga (Agente 5)
          </h2>
          <p className="text-sm text-[#8F95A0] mt-1">
            Generadas al cerrar cada volumen para trasladar hechos, edades actualizadas de Zoe y Maya, desgaste de Ethan y Hannah y cabos abiertos al volumen siguiente.
          </p>
        </div>

        {chroniclesList.length === 0 ? (
          <div className="p-6 rounded-lg border border-[#22262E] bg-[#121418]">
            <p className="text-sm text-[#A5AAB5]">
              Todavía no se ha cerrado ningún volumen. Cuando finalices un libro, pulsa{' '}
              <span className="text-[#F4F1EA] font-medium">
                «Cerrar Libro Actual y Preparar Siguiente Volumen»
              </span>{' '}
              en la pestaña <span className="text-[#D4A359]">Exportación y Cierre</span> para que el Agente 5 consolide su Crónica.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {chroniclesList.map((chronicle) => (
              <div
                key={chronicle.fromBook}
                className="p-5 rounded-lg border border-[#22262E] bg-[#121418] space-y-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[#1E222A]">
                  <div>
                    <h3 className="font-editorial text-base font-semibold text-[#F5F2EB]">
                      Crónica del Libro {chronicle.fromBook}: {chronicle.bookTitle}
                    </h3>
                    <p className="text-xs text-[#8D939E] mt-1">
                      Zoe: {chronicle.zoeAgeEnd} · Maya: {chronicle.mayaAgeEnd} · Ethan–Hannah: {chronicle.ethanHannahStatus}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-[#7C828E] tabular-nums">
                    {chronicle.generatedAt.slice(0, 10)}
                  </span>
                </div>

                <textarea
                  value={chronicle.chronicleMarkdown}
                  onChange={(e) => onUpdateChronicle(chronicle.fromBook, e.target.value)}
                  rows={8}
                  className="w-full p-3.5 rounded bg-[#0C0E11] border border-[#22262E] text-xs font-mono text-[#D5D2CA] leading-relaxed focus:outline-none focus:border-[#D4A359]/60"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Semillero de Universo Compartido (Personajes Paralelos y Easter Eggs) */}
      <SharedUniverseSection
        seeds={state.sharedUniverseSeeds}
        onAddManualSeed={onAddManualSeed}
        onDeleteSeed={onDeleteSeed}
      />
    </div>
  );
};
