import React, { useState } from 'react';
import { Cloud, Loader2, ShieldAlert, X } from 'lucide-react';
import { DRIVE_FOLDER_NAME, DRIVE_SYNC_FILENAME } from '../services/googleDriveSync';

export interface DriveConfirmRequest {
  mode: 'create' | 'overwrite' | 'manual';
  title: string;
  description: string;
  summaryLines: string[];
  allowEnableAutoSync: boolean;
  defaultAutoSyncChecked: boolean;
}

interface DriveConfirmModalProps {
  request: DriveConfirmRequest | null;
  isSubmitting: boolean;
  onConfirm: (enableAutoSync: boolean) => void;
  onCancel: () => void;
}

export const DriveConfirmModal: React.FC<DriveConfirmModalProps> = ({
  request,
  isSubmitting,
  onConfirm,
  onCancel,
}) => {
  const [autoSyncChecked, setAutoSyncChecked] = useState(
    request?.defaultAutoSyncChecked ?? true
  );

  React.useEffect(() => {
    if (request) {
      setAutoSyncChecked(request.defaultAutoSyncChecked);
    }
  }, [request]);

  if (!request) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-lg rounded-lg border border-[#2B313D] bg-[#12151B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#22262E] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-md bg-[#10241B] border border-[#22573E]">
              <Cloud className="w-4 h-4 text-[#34D399]" aria-hidden="true" />
            </div>
            <div>
              <h2 id="drive-confirm-title" className="font-editorial text-base font-semibold text-[#F5F2EB]">
                {request.title}
              </h2>
              <p className="text-[11px] font-mono text-[#8A909C] break-all">
                Mi unidad / {DRIVE_FOLDER_NAME} / {DRIVE_SYNC_FILENAME}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            aria-label="Cerrar"
            className="p-1.5 text-[#8A909C] hover:text-[#F5F2EB] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4">
          <p className="text-xs text-[#D1D4DC] leading-relaxed">{request.description}</p>

          {request.summaryLines.length > 0 && (
            <div className="p-3.5 rounded-md bg-[#0C0E12] border border-[#22262E] space-y-1.5">
              <p className="text-[11px] font-mono text-[#D4A359] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Cambios que se escribirán en tu Google Drive:</span>
              </p>
              <ul className="space-y-1 text-xs text-[#C5C8D0] list-disc pl-4">
                {request.summaryLines.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {request.allowEnableAutoSync && (
            <label className="flex items-start gap-2.5 p-3 rounded-md bg-[#101C17] border border-[#1E4734] cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncChecked}
                onChange={(e) => setAutoSyncChecked(e.target.checked)}
                disabled={isSubmitting}
                className="mt-0.5 accent-[#34D399] cursor-pointer"
              />
              <span className="text-xs text-[#B9EBD2] leading-relaxed">
                Autorizar guardado automático silencioso en{' '}
                <span className="font-mono text-[11px] text-[#E6FAF0]">
                  {DRIVE_FOLDER_NAME}/{DRIVE_SYNC_FILENAME}
                </span>{' '}
                durante esta sesión cada vez que se apruebe una fase, se complete un lote del Mini-Libro, se genere o valide un capítulo de Fase 2, se guarde feedback o se importe un backup.
              </span>
            </label>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[#0E1014] border-t border-[#22262E] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium text-[#B8BDC7] hover:text-[#F5F2EB] border border-[#2B303B] rounded-md transition-colors disabled:opacity-40 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onConfirm(request.allowEnableAutoSync ? autoSyncChecked : false)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#07150E] bg-[#34D399] hover:bg-[#4AE0A9] disabled:opacity-50 rounded-md transition-colors cursor-pointer"
          >
            {isSubmitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {isSubmitting
                ? 'Guardando en Drive...'
                : request.mode === 'create'
                  ? 'Confirmar y crear archivo en Drive'
                  : 'Confirmar y guardar en Drive'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
