import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  Library,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
} from 'lucide-react';
import type { BookNumber, BookState, VolumeChronicle } from '../types/saga';
import {
  DEFAULT_UNIVERSE_ID,
  type CreateUniverseDto,
  type UniverseId,
  type UniverseIndexEntry,
} from '../types/universe';
import type { EffectiveBudgetSummary } from '../utils/costEstimator';
import { getBookValidationStats } from '../utils/storage';
import { UniverseCreateModal } from './UniverseCreateModal';

export type WorkspaceTab = 'bible' | 'phase1' | 'phase2' | 'phase3' | 'export';

export interface BudgetBarProps {
  apiKeyReady: boolean;
  summary: EffectiveBudgetSummary;
  onUpdateBudget: (patch: { limitEur?: number; initialSpentEur?: number; resetTracked?: boolean }) => void;
}

export interface DriveStatusProps {
  connected: boolean;
  connecting: boolean;
  syncing: boolean;
  userEmail: string | null;
  lastSyncedAt: string | null;
  autoSyncEnabled: boolean;
  isSynced?: boolean;
  onConnect: () => void;
  onReconnect: () => void;
  onManualSave: () => void;
  onDisconnect: () => void;
}

export interface UniverseSwitcherProps {
  activeUniverseId: UniverseId;
  universes: UniverseIndexEntry[];
  switching: boolean;
  creating: boolean;
  onSelectUniverse: (id: UniverseId) => void;
  onCreateUniverse: (dto: CreateUniverseDto) => Promise<void>;
}

export interface RemoteAuthBarProps {
  authRequired: boolean;
  userEmail: string | null;
  onSignOut: () => void;
  onCloudSync?: () => void;
  syncingCloud?: boolean;
}

interface TopBarProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  activeBook: BookNumber;
  onBookChange: (book: BookNumber) => void;
  books: Record<BookNumber, BookState>;
  chronicles: Partial<Record<BookNumber, VolumeChronicle>>;
  onExportBackup: () => void;
  drive: DriveStatusProps;
  budget: BudgetBarProps;
  universe?: UniverseSwitcherProps;
  remoteAuth?: RemoteAuthBarProps;
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onTabChange,
  activeBook,
  onBookChange,
  books,
  chronicles,
  onExportBackup,
  drive,
  universe,
  remoteAuth,
}) => {
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const currentBook = books[activeBook];
  const currentValidation = getBookValidationStats(currentBook);
  const activeUniverseEntry = universe?.universes.find(
    (u) => u.id === universe.activeUniverseId
  );
  const isDefaultUniverse = !universe || universe.activeUniverseId === DEFAULT_UNIVERSE_ID;
  const activeUniverseDisplayName =
    activeUniverseEntry?.name ||
    (isDefaultUniverse ? 'Trilogía Claire y Ethan' : universe!.activeUniverseId);
  const reloadStateTooltip = isDefaultUniverse
    ? 'Recargar estado desde data/orquestador_saga_claire_y_ethan_cloud.json'
    : `Recargar estado desde data/universes/${universe!.activeUniverseId}/state.json`;
  const visibleBookCount = Math.min(3, Math.max(1, activeUniverseEntry?.bookCount ?? 3));
  const visibleBooks = ([1, 2, 3] as BookNumber[]).slice(0, visibleBookCount);
  const bookGridClass =
    visibleBookCount === 1
      ? 'grid grid-cols-1 gap-3'
      : visibleBookCount === 2
        ? 'grid grid-cols-1 md:grid-cols-2 gap-3'
        : 'grid grid-cols-1 md:grid-cols-3 gap-3';

  const navItems: Array<{ id: WorkspaceTab; label: string; locked?: boolean }> = [
    { id: 'bible', label: 'Biblia y Crónicas' },
    { id: 'phase1', label: 'Fase 1 · Escaleta' },
    { id: 'phase2', label: 'Fase 2 · Producción', locked: !currentBook.phase1Approved },
    { id: 'phase3', label: 'Fase 3 · Ensamblaje Final', locked: !currentValidation.allValidated },
    { id: 'export', label: 'Exportación y Cierre' },
  ];

  const syncedTimeLabel = formatSyncTime(drive.lastSyncedAt);

  return (
    <div className="flex flex-col gap-3">
      {/* Floating Capsule Header */}
      <header
        style={{
          background: 'var(--glass-bg-elevated)',
          backdropFilter: 'var(--glass-blur)',
          WebkitBackdropFilter: 'var(--glass-blur)',
          border: '1px solid var(--glass-border)',
          boxShadow: 'var(--glass-shadow)',
        }}
        className="rounded-[28px] lg:rounded-full px-3.5 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2"
      >
        {/* Zone 1: 40x40px Inline SVG Square Logo + Title & Subtitle */}
        <button
          type="button"
          onClick={() => onTabChange('phase1')}
          className="flex items-center gap-3 text-left whitespace-nowrap shrink-0 cursor-pointer group"
        >
          <span
            className="w-10 h-10 rounded-[14px] flex items-center justify-center shrink-0 shadow-sm"
            style={{ background: 'linear-gradient(135deg, #0ea5e9, #8b5cf6)' }}
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <path
                d="M4 5.5C4 4.67157 4.67157 4 5.5 4H10.5C11.3284 4 12 4.67157 12 5.5V19.5C12 18.6716 11.3284 18 10.5 18H5.5C4.67157 18 4 18.6716 4 19.5V5.5Z"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="M20 5.5C20 4.67157 19.3284 4 18.5 4H13.5C12.6716 4 12 4.67157 12 5.5V19.5C12 18.6716 12.6716 18 13.5 18H18.5C19.3284 18 20 18.6716 20 19.5V5.5Z"
                stroke="#ffffff"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span className="flex flex-col">
            <span className="text-sm sm:text-[15px] font-bold tracking-tight text-[#0f172a] group-hover:text-[#0ea5e9] transition-colors leading-tight">
              Orquestador de Saga
            </span>
            <span className="text-[11px] font-medium text-[#64748b] leading-tight">
              {activeUniverseDisplayName}
            </span>
          </span>
        </button>

        {/* Zone 2: Pill Navigation */}
        <nav
          aria-label="Navegación principal"
          className="flex items-center gap-1.5 overflow-x-auto py-0.5 px-1 rounded-full bg-white/50 border border-white/80"
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`px-3 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0f172a] hover:bg-white/75'
                }`}
              >
                {item.locked && (
                  <Lock
                    className={`w-3 h-3 ${isActive ? 'text-white/90' : 'text-[#64748b]'}`}
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Local Sync + Local/Remote Mode Pill + Backup */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {!drive.connected ? (
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={drive.connecting}
                onClick={drive.onConnect}
                title="Conectar Google Drive o carpeta local del proyecto"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0f172a] bg-white/85 hover:bg-white border border-slate-200/80 disabled:opacity-60 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
              >
                {drive.connecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0ea5e9]" aria-hidden="true" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
                )}
                <span>{drive.connecting ? 'Conectando...' : 'Conectar Carpeta Local'}</span>
              </button>

              <button
                type="button"
                disabled={drive.connecting}
                onClick={drive.onReconnect}
                title={reloadStateTooltip}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0f172a] bg-white/75 hover:bg-white border border-white/80 disabled:opacity-50 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
                <span>Recargar del Proyecto</span>
              </button>
            </div>
          ) : (
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <div
                title="Sincronizado con carpeta local data/ y libros/"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#047857] bg-[#10b981]/12 border border-[#10b981]/30 rounded-full whitespace-nowrap"
              >
                {drive.syncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#10b981]" aria-hidden="true" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
                )}
                <span>
                  {drive.syncing
                    ? 'Sincronizando...'
                    : syncedTimeLabel
                      ? `Sincronizado en Proyecto · ${syncedTimeLabel}`
                      : 'Sincronizado en Proyecto'}
                </span>
              </div>

              <button
                type="button"
                disabled={drive.syncing}
                onClick={drive.onManualSave}
                title={
                  drive.isSynced
                    ? 'Todo guardado y sincronizado en el proyecto (al día)'
                    : 'Hay cambios pendientes de guardar o sincronizar'
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border disabled:opacity-50 rounded-full transition-colors whitespace-nowrap cursor-pointer shadow-xs ${
                  drive.isSynced
                    ? 'text-white bg-[#10b981] hover:bg-[#059669] border-[#059669]'
                    : 'text-[#0f172a] bg-[#f59e0b] hover:bg-[#fbbf24] border-[#d97706]'
                }`}
              >
                <CloudUpload
                  className={`w-3.5 h-3.5 ${drive.isSynced ? 'text-white' : 'text-[#0f172a]'}`}
                  aria-hidden="true"
                />
                <span>{drive.isSynced ? 'Guardar en Proyecto · Al día' : 'Guardar en Proyecto'}</span>
              </button>

              <button
                type="button"
                disabled={drive.syncing || drive.connecting}
                onClick={drive.onReconnect}
                title={reloadStateTooltip}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0f172a] bg-white/75 hover:bg-white border border-white/80 disabled:opacity-50 rounded-full transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
                <span>Recargar del Proyecto</span>
              </button>
            </div>
          )}

          {remoteAuth?.authRequired ? (
            <div className="inline-flex items-center gap-1.5">
              {remoteAuth.onCloudSync && (
                <button
                  type="button"
                  disabled={remoteAuth.syncingCloud}
                  onClick={remoteAuth.onCloudSync}
                  title="Comprobar y sincronizar versiones con la nube"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#6d28d9] bg-[#8b5cf6]/10 hover:bg-[#8b5cf6]/18 border border-[#8b5cf6]/30 disabled:opacity-50 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {remoteAuth.syncingCloud ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Sync Nube</span>
                </button>
              )}
              <button
                type="button"
                onClick={remoteAuth.onSignOut}
                title={remoteAuth.userEmail ? `Sesión: ${remoteAuth.userEmail}` : 'Cerrar sesión remota'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0f172a] bg-white/80 hover:bg-white border border-slate-200/80 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
                <span>Salir</span>
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5">
              {remoteAuth?.onCloudSync && (
                <button
                  type="button"
                  disabled={remoteAuth.syncingCloud}
                  onClick={remoteAuth.onCloudSync}
                  title="Sincronizar este PC con Firebase (baja la nube si está más avanzada, sube si local está más avanzado o abre el selector de conflicto)"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#6d28d9] bg-[#8b5cf6]/10 hover:bg-[#8b5cf6]/18 border border-[#8b5cf6]/30 disabled:opacity-50 rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {remoteAuth.syncingCloud ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Sync Nube</span>
                </button>
              )}
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-full border border-[#10b981]/30 bg-[#10b981]/12 text-[#047857] whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#10b981] shrink-0" aria-hidden="true" />
                <span>Modo Local (Antigravity)</span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] hover:brightness-105 rounded-full transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar Backup</span>
          </button>
        </div>
      </header>

      {/* Multi-Universe Selector Bar */}
      {universe && (
        <div
          style={{
            background: 'var(--glass-bg-card)',
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
            border: '1px solid var(--glass-border)',
            boxShadow: '0 10px 26px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
          }}
          className="rounded-full px-4 py-2 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-[#0ea5e9] whitespace-nowrap">
              {universe.switching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Library className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Universo activo</span>
            </span>

            <select
              aria-label="Seleccionar universo editorial"
              value={universe.activeUniverseId}
              disabled={universe.switching || universe.creating}
              onChange={(e) => universe.onSelectUniverse(e.target.value)}
              className="px-3.5 py-1.5 rounded-full bg-white/85 hover:bg-white border border-slate-200/80 text-xs font-semibold text-[#0f172a] focus:outline-none focus:border-[#0ea5e9] disabled:opacity-60 cursor-pointer max-w-[300px] truncate"
            >
              {(universe.universes.length > 0
                ? universe.universes
                : [
                    {
                      id: universe.activeUniverseId,
                      name: activeUniverseDisplayName,
                      subtitle: '',
                      bookCount: 3,
                      createdAt: '',
                      updatedAt: '',
                      revision: null,
                    },
                  ]
              ).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} ({entry.id})
                </option>
              ))}
            </select>

            {activeUniverseEntry?.subtitle && (
              <span className="hidden lg:inline text-[11px] text-[#64748b] truncate max-w-[360px]">
                {activeUniverseEntry.subtitle}
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={universe.switching || universe.creating}
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold text-[#0f172a] bg-white/85 hover:bg-white border border-[#0ea5e9]/35 hover:border-[#0ea5e9]/60 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5 text-[#0ea5e9]" aria-hidden="true" />
            <span>Nuevo Universo</span>
          </button>
        </div>
      )}

      {/* Book Pills Selector */}
      <div className={bookGridClass}>
        {visibleBooks.map((num) => {
          const book = books[num];
          const isSelected = activeBook === num;
          const valStats = getBookValidationStats(book);
          const totalCount = book.chapters.length;
          const hasChronicle = Boolean(chronicles[num]);
          const allMiniReady =
            totalCount > 0 && book.chapters.every((c) => Boolean(c.miniBookExcerpts?.ES?.trim()));
          const isPhase1Ready = Boolean(
            allMiniReady && (!book.phase1Audit || book.phase1Audit.agent2B.score >= 6)
          );
          const isCert10 = Boolean(
            book.phase1Audit?.bothCertified &&
              book.phase1Audit.agent2A.score === 10 &&
              book.phase1Audit.agent2B.score === 10
          );

          const statusText = hasChronicle
            ? 'Cerrado · Crónica consolidada'
            : valStats.allValidated
              ? `Fase 3 lista · ${valStats.validated}/${totalCount} validados`
              : book.phase1Approved
                ? `Fase 2 · ${valStats.validated}/${totalCount || book.targetChapterCount} validados`
                : isCert10 && allMiniReady
                  ? `Fase 1 certificada 10/10 · ${totalCount} caps`
                  : isPhase1Ready
                    ? `Fase 1 lista para aprobar · ${totalCount} caps`
                    : totalCount > 0
                      ? `Fase 1 en progreso · ${totalCount} caps`
                      : `Pendiente · ${book.targetChapterCount} caps`;

          return (
            <button
              key={num}
              type="button"
              onClick={() => onBookChange(num)}
              style={{
                background: isSelected ? 'var(--glass-bg-elevated)' : 'var(--glass-bg-pill)',
                backdropFilter: 'var(--glass-blur)',
                WebkitBackdropFilter: 'var(--glass-blur)',
                boxShadow: isSelected
                  ? '0 14px 32px rgba(14, 165, 233, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95)'
                  : '0 8px 20px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
              }}
              className={`text-left px-5 py-3 rounded-[20px] border transition-all cursor-pointer ${
                isSelected
                  ? 'border-[#0ea5e9]/60 ring-1 ring-[#0ea5e9]/25'
                  : 'border-white/80 hover:border-[#0ea5e9]/40'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`text-xs font-mono font-semibold tabular-nums flex items-center gap-1.5 ${
                    isSelected ? 'text-[#0ea5e9]' : 'text-[#64748b]'
                  }`}
                >
                  <span>Libro {num}</span>
                  {drive.connected && isSelected && (
                    <Cloud className="w-3 h-3 text-[#10b981]" aria-hidden="true" />
                  )}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#64748b] truncate">
                  {statusText}
                </span>
              </div>
              <p
                className={`text-[14.5px] leading-snug mt-0.5 truncate ${
                  isSelected ? 'text-[#0f172a] font-bold' : 'text-[#475569] font-medium'
                }`}
                title={book.title}
              >
                {book.title}
              </p>
            </button>
          );
        })}
      </div>

      {universe && (
        <UniverseCreateModal
          open={createModalOpen}
          isSubmitting={universe.creating}
          onCreate={universe.onCreateUniverse}
          onClose={() => setCreateModalOpen(false)}
        />
      )}
    </div>
  );
};
