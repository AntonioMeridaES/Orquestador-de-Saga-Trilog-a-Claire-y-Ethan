import React, { useEffect, useState } from 'react';
import { Loader2, Plus, Sparkles, X } from 'lucide-react';
import {
  isValidUniverseId,
  slugifyUniverseName,
  type CreateUniverseDto,
} from '../types/universe';

interface UniverseCreateModalProps {
  open: boolean;
  isSubmitting: boolean;
  onCreate: (dto: CreateUniverseDto) => Promise<void>;
  onClose: () => void;
}

export const UniverseCreateModal: React.FC<UniverseCreateModalProps> = ({
  open,
  isSubmitting,
  onCreate,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [customId, setCustomId] = useState('');
  const [idTouched, setIdTouched] = useState(false);
  const [subtitle, setSubtitle] = useState('');
  const [bookTitle1, setBookTitle1] = useState('');
  const [bookTitle2, setBookTitle2] = useState('');
  const [bookTitle3, setBookTitle3] = useState('');
  const [bible, setBible] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isSubmitting, onClose]);

  if (!open) return null;

  const computedId = idTouched ? customId.trim() : slugifyUniverseName(name);

  const resetForm = () => {
    setName('');
    setCustomId('');
    setIdTouched(false);
    setSubtitle('');
    setBookTitle1('');
    setBookTitle2('');
    setBookTitle3('');
    setBible('');
    setError(null);
  };

  const handleClose = () => {
    if (isSubmitting) return;
    resetForm();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setError('El nombre del universo debe tener entre 2 y 120 caracteres.');
      return;
    }

    if (!isValidUniverseId(computedId)) {
      setError(
        'El ID debe tener entre 2 y 48 caracteres usando solo minúsculas, números y guiones [a-z0-9-].'
      );
      return;
    }

    const bookTitles = [bookTitle1, bookTitle2, bookTitle3]
      .map((t) => t.trim())
      .filter(Boolean);

    const dto: CreateUniverseDto = {
      id: computedId,
      name: trimmedName,
      ...(subtitle.trim() ? { subtitle: subtitle.trim() } : {}),
      ...(bookTitles.length > 0 ? { bookTitles } : {}),
      ...(bible.trim() ? { bible: bible.trim() } : {}),
    };

    try {
      await onCreate(dto);
      resetForm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el universo.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-universe-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/25 backdrop-blur-sm p-4"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-[24px] border border-white/85 bg-[#f8fafc]/95 backdrop-blur-2xl shadow-2xl text-[#0f172a]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200/75 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0 text-white shadow-sm"
              style={{ background: 'linear-gradient(135deg, #0ea5e9, #8b5cf6)' }}
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="create-universe-title" className="text-base font-bold leading-tight">
                Nuevo Universo Editorial
              </h2>
              <p className="text-[11px] text-[#64748b]">
                Aislado en <span className="font-mono">data/universes/&lt;id&gt;/</span> · Hereda reglas editoriales universales
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-full text-[#64748b] hover:text-[#0f172a] hover:bg-white/80 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[#334155]">
                Nombre de la saga / universo *
              </span>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isSubmitting}
                placeholder="Ej. Crónicas de Valdemar"
                className="w-full px-3.5 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-[#334155]">
                Identificador (slug)
              </span>
              <input
                type="text"
                maxLength={48}
                value={computedId}
                onChange={(e) => {
                  setIdTouched(true);
                  setCustomId(e.target.value);
                }}
                disabled={isSubmitting}
                placeholder="cronicas-de-valdemar"
                className="w-full px-3.5 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs font-mono text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-[#334155]">
              Subtítulo o género (opcional)
            </span>
            <input
              type="text"
              maxLength={240}
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              disabled={isSubmitting}
              placeholder="Ej. Thriller histórico · Madrid 1928"
              className="w-full px-3.5 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-[#334155]">
              Títulos de libros iniciales (opcional, 1–3)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                maxLength={160}
                value={bookTitle1}
                onChange={(e) => setBookTitle1(e.target.value)}
                disabled={isSubmitting}
                placeholder="Libro 1"
                className="px-3 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
              />
              <input
                type="text"
                maxLength={160}
                value={bookTitle2}
                onChange={(e) => setBookTitle2(e.target.value)}
                disabled={isSubmitting}
                placeholder="Libro 2 (opcional)"
                className="px-3 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
              />
              <input
                type="text"
                maxLength={160}
                value={bookTitle3}
                onChange={(e) => setBookTitle3(e.target.value)}
                disabled={isSubmitting}
                placeholder="Libro 3 (opcional)"
                className="px-3 py-2 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
              />
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-[#334155]">
              Biblia inicial (opcional)
            </span>
            <textarea
              rows={3}
              maxLength={500000}
              value={bible}
              onChange={(e) => setBible(e.target.value)}
              disabled={isSubmitting}
              placeholder="Si lo dejas vacío, se creará una plantilla base sin personajes de otras sagas."
              className="w-full px-3.5 py-2.5 rounded-[12px] bg-white/90 border border-slate-200/90 text-xs text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#0ea5e9]"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[12px] bg-[#ef4444]/10 border border-[#ef4444]/30 text-xs text-[#b91c1c] font-medium"
            >
              {error}
            </div>
          )}

          {/* Footer */}
          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-200/70">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleClose}
              className="px-4 py-2 rounded-full text-xs font-medium text-[#475569] hover:text-[#0f172a] bg-white/80 hover:bg-white border border-slate-200/80 disabled:opacity-40 transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-60 transition-all shadow-sm cursor-pointer"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isSubmitting ? 'Creando...' : 'Crear Universo'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
