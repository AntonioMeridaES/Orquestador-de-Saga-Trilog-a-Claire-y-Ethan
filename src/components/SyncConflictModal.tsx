import React, { useEffect } from 'react';
import { AlertTriangle, CloudDownload, CloudUpload, Laptop, Loader2, X } from 'lucide-react';
import type { SyncVersionMeta } from '../services/syncConflictPolicy';
import type { UniverseId } from '../types/universe';

export interface SyncConflictRequest {
  universeId: UniverseId;
  local: SyncVersionMeta | null;
  remote: SyncVersionMeta | null;
  message?: string;
}

interface SyncConflictModalProps {
  conflict: SyncConflictRequest | null;
  resolving: 'push' | 'pull' | null;
  onResolve: (direction: 'push' | 'pull') => void;
  onCancel: () => void;
}

function formatUtcTimestamp(iso: string | undefined): string {
  if (!iso) return 'Sin fecha';
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return `${new Date(parsed).toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function VersionCard({
  label,
  icon,
  meta,
  accentClass,
}: {
  label: string;
  icon: React.ReactNode;
  meta: SyncVersionMeta | null;
  accentClass: string;
}) {
  return (
    <div className="rounded-[18px] bg-white/85 border border-slate-200/85 p-4 space-y-2.5 shadow-xs">
      <div className={`inline-flex items-center gap-1.5 text-xs font-bold ${accentClass}`}>
        {icon}
        <span>{label}</span>
      </div>
      {meta ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
          <div>
            <dt className="text-[11px] text-[#64748b]">Redactados</dt>
            <dd className="font-semibold text-[#0f172a] tabular-nums">
              {meta.draftedChapters} caps
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[#64748b]">Validados</dt>
            <dd className="font-semibold text-[#0f172a] tabular-nums">
              {meta.validatedChapters} caps
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11px] text-[#64748b]">Palabras totales</dt>
            <dd className="font-semibold text-[#0f172a] tabular-nums">
              {meta.totalWords.toLocaleString('es-ES')} palabras
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11px] text-[#64748b]">Fecha (UTC)</dt>
            <dd className="font-mono text-[11px] text-[#334155]">
              {formatUtcTimestamp(meta.updatedAt)}
            </dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11px] text-[#64748b]">Revisión</dt>
            <dd className="font-mono text-[11px] text-[#64748b]">
              {meta.revision.slice(0, 12) || '—'}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-xs text-[#64748b]">Sin copia disponible en este origen.</p>
      )}
    </div>
  );
}

export const SyncConflictModal: React.FC<SyncConflictModalProps> = ({
  conflict,
  resolving,
  onResolve,
  onCancel,
}) => {
  useEffect(() => {
    if (!conflict) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !resolving) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [conflict, resolving, onCancel]);

  if (!conflict) return null;

  const isBusy = resolving !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-conflict-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/28 backdrop-blur-sm p-4"
      onClick={() => {
        if (!isBusy) onCancel();
      }}
    >
      <div
        className="w-full max-w-2xl rounded-[26px] border border-white/85 bg-[#f8fafc]/95 backdrop-blur-2xl shadow-2xl text-[#0f172a] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-200/75 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-[12px] bg-[#f59e0b]/15 border border-[#f59e0b]/35 text-[#b45309] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </span>
            <div>
              <h2 id="sync-conflict-title" className="text-base font-bold leading-tight">
                Conflicto de versiones detectado
              </h2>
              <p className="text-[11px] font-mono text-[#64748b]">
                Universo: {conflict.universeId} · Protección anti-machaque activa
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            aria-label="Cerrar"
            className="p-1.5 rounded-full text-[#64748b] hover:text-[#0f172a] hover:bg-white/80 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <p className="text-xs text-[#475569] leading-relaxed">
            {conflict.message ||
              'La versión local y la versión en la nube han cambiado por separado. No se ha sobrescrito ningún dato. Compara ambos estados y decide cuál conservar:'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <VersionCard
              label="Versión Local"
              icon={<Laptop className="w-4 h-4" aria-hidden="true" />}
              meta={conflict.local}
              accentClass="text-[#0284c7]"
            />
            <VersionCard
              label="Versión en la Nube"
              icon={<CloudDownload className="w-4 h-4" aria-hidden="true" />}
              meta={conflict.remote}
              accentClass="text-[#7c3aed]"
            />
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5 border-t border-slate-200/70">
            <button
              type="button"
              disabled={isBusy}
              onClick={onCancel}
              className="px-4 py-2 rounded-full text-xs font-medium text-[#475569] hover:text-[#0f172a] bg-white/80 hover:bg-white border border-slate-200/80 disabled:opacity-40 transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isBusy || !conflict.remote}
              onClick={() => onResolve('pull')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 disabled:opacity-50 transition-all shadow-sm cursor-pointer"
            >
              {resolving === 'pull' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Conservar la versión en la nube (Descargar)</span>
            </button>
            <button
              type="button"
              disabled={isBusy || !conflict.local}
              onClick={() => onResolve('push')}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold text-[#b45309] bg-[#f59e0b]/12 hover:bg-[#f59e0b]/20 border border-[#f59e0b]/40 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {resolving === 'push' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Subir mi versión local (Sobrescribir)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
