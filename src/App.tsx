import { useCallback, useEffect, useRef, useState } from 'react';
import { exportPhase2ChapterDocx } from './utils/docxExport';
import { exportPhase2ChapterPdf } from './utils/pdfExport';
import { AgentLogPanel } from './components/AgentLogPanel';
import { FreeQuotaPanel } from './components/FreeQuotaPanel';
import { GlobalContinuityPanel } from './components/GlobalContinuityPanel';
import { auditBookDocuments, type DocumentAudit } from './services/documentAudit';
import { BibleChroniclesView } from './components/BibleChroniclesView';
import { DriveConfirmModal, type DriveConfirmRequest } from './components/DriveConfirmModal';
import { RemoteAuthGate } from './components/RemoteAuthGate';
import { SyncConflictModal, type SyncConflictRequest } from './components/SyncConflictModal';
import {
  apiFetch,
  fetchSyncStatus,
  getRemoteIdToken,
  initRemoteAuth,
  isFirebaseClientConfigured,
  reconcileSyncApi,
  signInWithGoogleRemote,
  signOutRemote,
  type RemoteAuthUser,
} from './services/remoteAuth';
import { ExportAndCloseView } from './components/ExportAndCloseView';
import { Phase1EscaletaView } from './components/Phase1EscaletaView';
import { Phase2ProductionView } from './components/Phase2ProductionView';
import { Phase3AssemblyView } from './components/Phase3AssemblyView';
import { TopBar, type WorkspaceTab } from './components/TopBar';
import { BOOK_METADATA, TARGET_LANGUAGES } from './data/defaultBible';
import { buildChapterContext, isCertified, runChapterPipeline } from './services/chapterPipeline';
import { EDITORIAL_CONTROL_VERSION, hasCurrentEditorialChecks, isUnusableReview } from './services/editorialControls';
import { remainingChapterPlan, type FreeQuotaSnapshot } from './services/freeQuota';
import { applyLiteralReplacements, parseLiteralFeedback, isAlreadyAppliedLiteralFeedback } from './services/literalEdits';
import { globalContinuityInput, planGlobalContinuity, runGlobalContinuity } from './services/globalContinuity';
import {
  ApiRequestError,
  RATE_LIMIT_MAX_RETRIES,
  RATE_LIMIT_WAIT_SECONDS,
  RPM_COOLDOWN_SECONDS,
  buildBookDigestForChronicle,
  buildPriorChaptersSummary,
  editorialApi,
  getPriorChronicles,
  setRateLimitListener,
  waitSecondsAbortable,
} from './services/editorialApi';
import {
  DRIVE_FOLDER_NAME,
  DRIVE_SYNC_FILENAME,
  DriveAuthExpiredError,
  DriveInsufficientScopeError,
  createUniverseApi,
  downloadCloudBackupFile,
  fetchUniverseIndex,
  findCloudBackupFile,
  getDriveAccessToken,
  initDriveAuth,
  loadUniverseStateOrNull,
  shouldLoadCloudOverLocal,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  uploadCloudBackupFile,
} from './services/googleDriveSync';
import {
  DEFAULT_UNIVERSE_ID,
  type CreateUniverseDto,
  type UniverseId,
  type UniverseIndexEntry,
} from './types/universe';
import { setActiveExportUniverseId } from './utils/localExportMirror';
import type {
  AgentId,
  AgentLogEntry,
  AppliedFeedbackSnapshot,
  AuditReport,
  BookAssemblyData,
  BookNumber,
  ChapterData,
  ChapterProductionRun,
  CriticQAReport,
  DoubleAuditResult,
  LanguageCode,
  ParallelCharacterSeed,
  Phase1LiveProgress,
  SagaState,
  TargetLanguageCode,
  ThinkingLevelName,
} from './types/saga';
import {
  DEFAULT_MONTHLY_BUDGET_EUR,
  calculateUsageCostEur,
  getEffectiveBudget,
} from './utils/costEstimator';
import {
  MINIBOOK_BATCH_SIZE,
  analyzeBookPhase1Progress,
  appendFeedbackRecord,
  assembleMiniBookMarkdown,
  composeCumulativeEditorNotes,
  countWords,
  exportSagaBackupJson,
  getBookValidationStats,
  getNextChapterAction,
  loadSagaState,
  mergeParallelSeeds,
  parseImportedBackupJson,
  saveSagaState,
} from './utils/storage';

function makeLogId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [state, setState] = useState<SagaState>(() => loadSagaState(DEFAULT_UNIVERSE_ID));
  const [universeIndex, setUniverseIndex] = useState<UniverseIndexEntry[]>([]);
  const [activeUniverseId, setActiveUniverseId] = useState<UniverseId>(DEFAULT_UNIVERSE_ID);
  const [universeSwitching, setUniverseSwitching] = useState(false);
  const [universeCreating, setUniverseCreating] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('phase1');
  const [phase2ChapterNum, setPhase2ChapterNum] = useState<number>(() => {
    const initial = loadSagaState(DEFAULT_UNIVERSE_ID);
    return getBookValidationStats(initial.books[initial.activeBook]).nextUnlockedChapter;
  });
  const [isBusy, setIsBusy] = useState(false);
  const [documentAudit, setDocumentAudit] = useState<DocumentAudit | null>(null);
  const [maxChapterRounds, setMaxChapterRounds] = useState<1 | 2>(1);
  const [activeOpLabel, setActiveOpLabel] = useState<string | null>(null);
  const [phase1Progress, setPhase1Progress] = useState<Phase1LiveProgress | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Google Drive cloud sync state (OAuth access token stays strictly in-memory in googleDriveSync.ts)
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [driveUserEmail, setDriveUserEmail] = useState<string | null>(null);
  const [driveLastSyncedAt, setDriveLastSyncedAt] = useState<string | null>(null);
  const [driveAutoSyncAuthorized, setDriveAutoSyncAuthorized] = useState(false);
  const [drivePermissionError, setDrivePermissionError] = useState(false);
  const [driveConfirmRequest, setDriveConfirmRequest] = useState<DriveConfirmRequest | null>(null);

  // API key availability & monthly EUR credit cap checked on load via /api/health
  const [apiKeyReady, setApiKeyReady] = useState<boolean>(true);
  const [defaultBudgetLimitEur, setDefaultBudgetLimitEur] = useState<number>(
    DEFAULT_MONTHLY_BUDGET_EUR
  );

  // Remote Google Auth (L2) & Anti-Overwrite Cloud Sync state (local mode keeps authRequired = false)
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [authRequired, setAuthRequired] = useState<boolean>(false);
  const [remoteUser, setRemoteUser] = useState<RemoteAuthUser | null>(null);
  const [remoteAuthLoading, setRemoteAuthLoading] = useState<boolean>(false);
  const [remoteAuthError, setRemoteAuthError] = useState<string | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState<boolean>(false);
  const [syncConflict, setSyncConflict] = useState<SyncConflictRequest | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState<'push' | 'pull' | null>(null);

  const stateRef = useRef<SagaState>(state);
  const activeUniverseIdRef = useRef<UniverseId>(DEFAULT_UNIVERSE_ID);
  const driveAutoSyncRef = useRef<boolean>(false);
  const pendingDriveUploadRef = useRef<{
    targetState: SagaState;
    existingFileId?: string | null;
    reason: string;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeOpBeforeRetryRef = useRef<string | null>(null);
  const lastLoggedRetryKeyRef = useRef<string | null>(null);
  const [quotaSnapshot, setQuotaSnapshot] = useState<FreeQuotaSnapshot | null>(null);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [busyElapsedSec, setBusyElapsedSec] = useState(0);

  useEffect(() => {
    if (!isBusy) {
      setBusyElapsedSec(0);
      return;
    }
    setBusyElapsedSec(0);
    const timer = window.setInterval(() => setBusyElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isBusy]);

  const refreshQuota = useCallback(async () => {
    try {
      const response = await apiFetch('/api/quota', { cache: 'no-store' });
      if (response.ok) setQuotaSnapshot(await response.json());
    } catch {
      // Ignore transient polling failures
    }
  }, []);

  const canAccessProtectedApi = authChecked && (!authRequired || Boolean(remoteUser));

  useEffect(() => {
    if (!canAccessProtectedApi) return;
    void refreshQuota();
    const timer = setInterval(() => void refreshQuota(), 10000);
    return () => clearInterval(timer);
  }, [refreshQuota, isBusy, canAccessProtectedApi]);

  useEffect(() => {
    stateRef.current = state;
    saveSagaState(state, activeUniverseIdRef.current);
  }, [state]);

  useEffect(() => {
    activeUniverseIdRef.current = activeUniverseId;
    setActiveExportUniverseId(activeUniverseId);
  }, [activeUniverseId]);

  const refreshUniverseIndex = useCallback(async (): Promise<UniverseIndexEntry[]> => {
    try {
      const idx = await fetchUniverseIndex();
      setUniverseIndex(idx.universes);
      return idx.universes;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    if (!canAccessProtectedApi) return;
    void refreshUniverseIndex();
  }, [refreshUniverseIndex, canAccessProtectedApi]);

  useEffect(() => {
    driveAutoSyncRef.current = driveAutoSyncAuthorized;
  }, [driveAutoSyncAuthorized]);

  // Listen to Firebase Auth state (only marks connected when in-memory Drive OAuth token exists)
  useEffect(() => {
    return initDriveAuth(
      (user) => {
        setDriveConnected(true);
        setDriveUserEmail(user.email || user.displayName || null);
      },
      () => {
        setDriveConnected(false);
        setDriveUserEmail(null);
        setDriveAutoSyncAuthorized(false);
        driveAutoSyncRef.current = false;
      }
    );
  }, []);

  // Verify server GEMINI_API_KEY status, optional EUR budget cap & authMode on load
  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (data) {
          if (typeof data.apiKeyConfigured === 'boolean') {
            setApiKeyReady(data.apiKeyConfigured);
          }
          if (typeof data.authRequired === 'boolean') {
            setAuthRequired(data.authRequired);
          }
          const serverLimit = Number(data.defaultMonthlyBudgetEur);
          if (Number.isFinite(serverLimit) && serverLimit > 0) {
            setDefaultBudgetLimitEur(serverLimit);
          }
        }
        setAuthChecked(true);
      })
      .catch(() => {
        // Keep local mode optimistic default if dev server is restarting momentarily
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Only initialize Firebase remote auth when the server explicitly runs in AUTH_MODE=remote
  useEffect(() => {
    if (!authChecked || !authRequired) return;
    let active = true;
    return initRemoteAuth(
      (user) => {
        setRemoteAuthLoading(true);
        void (async () => {
          try {
            const probe = await apiFetch('/api/universes', { cache: 'no-store' });
            if (!active) return;
            if (probe.status === 401 || probe.status === 403) {
              const errBody = (await probe.json().catch(() => ({}))) as { error?: string };
              await signOutRemote();
              if (!active) return;
              setRemoteUser(null);
              setRemoteAuthError(
                errBody.error || 'Esta cuenta Google no está autorizada para acceder a este entorno.'
              );
              return;
            }
            setRemoteUser(user);
            setRemoteAuthError(null);
          } catch {
            if (!active) return;
            setRemoteUser(null);
            setRemoteAuthError('No se pudo verificar la autorización con el servidor.');
          } finally {
            if (active) setRemoteAuthLoading(false);
          }
        })();
      },
      () => {
        if (!active) return;
        setRemoteUser(null);
        setRemoteAuthLoading(false);
      }
    );
  }, [authChecked, authRequired]);

  const appendLog = useCallback(
    (
      entry: Omit<AgentLogEntry, 'id' | 'timestamp' | 'model'> & { model?: string }
    ): string => {
      const id = makeLogId();
      const full: AgentLogEntry = {
        ...entry,
        id,
        timestamp: new Date().toISOString(),
        model: entry.model || 'gemini-4-hydrogen',
      };
      const next = { ...stateRef.current, logs: [full, ...stateRef.current.logs].slice(0, 250) };
      stateRef.current = next;
      saveSagaState(next, activeUniverseIdRef.current);
      setState(next);
      return id;
    },
    []
  );

  const updateLog = useCallback(
    (id: string, patch: Partial<AgentLogEntry>) => {
      const prev = stateRef.current;
        const existing = prev.logs.find((item) => item.id === id);
        const shouldTrackUsage = Boolean(patch.usage && !existing?.usage);
        const callEur = shouldTrackUsage ? calculateUsageCostEur(patch.usage) : 0;

        const nextBudget =
          shouldTrackUsage && callEur > 0
            ? {
                limitEur: prev.budget?.limitEur ?? defaultBudgetLimitEur,
                initialSpentEur: prev.budget?.initialSpentEur ?? 0,
                trackedSpentEur: Number(
                  ((prev.budget?.trackedSpentEur ?? 0) + callEur).toFixed(6)
                ),
                updatedAt: new Date().toISOString(),
              }
            : prev.budget;

        const next = {
          ...prev,
          budget: nextBudget,
          logs: prev.logs.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        };
      stateRef.current = next;
      saveSagaState(next, activeUniverseIdRef.current);
      setState(next);
    },
    [defaultBudgetLimitEur]
  );

  const beginOperation = useCallback((label: string): AbortSignal => {
    setBannerError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setIsBusy(true);
    setActiveOpLabel(label);
    return controller.signal;
  }, []);

  const endOperation = useCallback(() => {
    abortRef.current = null;
    activeOpBeforeRetryRef.current = null;
    lastLoggedRetryKeyRef.current = null;
    setIsBusy(false);
    setActiveOpLabel(null);
    setPhase1Progress(null);
  }, []);

  // Bounded retry countdowns; provider overload (503) is distinct from quota exhaustion (429).
  useEffect(() => {
    setRateLimitListener((ev) => {
      if (!ev) {
        if (activeOpBeforeRetryRef.current) {
          setActiveOpLabel(activeOpBeforeRetryRef.current);
          activeOpBeforeRetryRef.current = null;
        }
        lastLoggedRetryKeyRef.current = null;
        return;
      }

      const code = ev.statusCode || 429;
      const retryLabel = `${code === 503 ? 'Gemini saturado (503)' : `Error 429 [${ev.quotaScope}]`} · Reintento ${ev.attempt}/${ev.maxRetries} en ${ev.remainingSeconds}s...`;
      if (!activeOpBeforeRetryRef.current) {
        setActiveOpLabel((prev) => {
          activeOpBeforeRetryRef.current = prev;
          return retryLabel;
        });
      } else {
        setActiveOpLabel(retryLabel);
      }

      setPhase1Progress((prev) =>
        prev
          ? {
              ...prev,
              statusMessage: retryLabel,
            }
          : prev
      );

      const retryKey = `${ev.url}-${ev.attempt}-${ev.totalWaitSeconds}`;
      if (lastLoggedRetryKeyRef.current !== retryKey) {
        lastLoggedRetryKeyRef.current = retryKey;
        const shortScope = ev.quotaScope.split(' ')[0];
        appendLog({
          bookNumber: stateRef.current.activeBook,
          agentId: 'AGENT_1',
          agentName: code === 503 ? 'Saturación temporal de Gemini · 503' : `Control de Cuota · 429 ${shortScope}`,
          model: ev.model || (ev.url === '/api/agents/write-chapter' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite'),
          thinkingLevel: 'low',
          status: 'warning',
          scoreLabel: `${code} ${shortScope} · ${ev.attempt}/${ev.maxRetries}`,
          message: `La API devolvió ${code} [${ev.quotaScope}]. Esperando ${ev.totalWaitSeconds}s antes del reintento automático ${ev.attempt}/${ev.maxRetries} sin perder el progreso.`,
          detail: [
            `Clasificación de cuota: ${ev.quotaScope}`,
            `Endpoint: ${ev.url}`,
            `Política activa: hasta ${ev.maxRetries} reintento(s); espera actual ${ev.totalWaitSeconds}s. La cuota diaria detiene sin reintentar.`,
            '',
            'Detalle exacto devuelto por la API:',
            ev.rawApiError,
          ].join('\n'),
        });
      }
    });

    return () => setRateLimitListener(null);
  }, [appendLog]);

  // Mandatory 25-second RPM/TPM safety cooldown helper with live countdown
  const waitRpmCooldown = useCallback(
    async (
      nextStepLabel: string,
      signal?: AbortSignal,
      updatePhase1?: boolean
    ) => {
      await waitSecondsAbortable(RPM_COOLDOWN_SECONDS, signal, (remaining) => {
        setActiveOpLabel(
          `Pausa de seguridad (${remaining}s/${RPM_COOLDOWN_SECONDS}s) antes de: ${nextStepLabel}`
        );
        if (updatePhase1) {
          setPhase1Progress((prev) =>
            prev
              ? {
                  ...prev,
                  statusMessage: `Pausa de seguridad (${remaining}s/${RPM_COOLDOWN_SECONDS}s) antes de ${nextStepLabel}...`,
                }
              : prev
          );
        }
      });
    },
    []
  );

  const handleStopOperation = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      appendLog({
        bookNumber: stateRef.current.activeBook,
        agentId: 'AGENT_1',
        agentName: 'Orquestador Editorial',
        thinkingLevel: 'low',
        status: 'warning',
        message: 'Operación detenida manualmente por el editor. Todo el progreso guardado sigue intacto en localStorage.',
      });
    }
  }, [appendLog]);

  const handleError = useCallback(
    (err: unknown, agentId: AgentId, agentName: string, thinkingLevel: ThinkingLevelName) => {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      const apiErr = err instanceof ApiRequestError ? err : null;
      const detail = apiErr?.rawApiError
        ? [
            apiErr.quotaScope ? `Clasificación de cuota: ${apiErr.quotaScope}` : null,
            'Detalle exacto devuelto por la API:',
            apiErr.rawApiError,
          ]
            .filter(Boolean)
            .join('\n')
        : undefined;
      const scoreLabel = apiErr?.isUnavailable503 ? '503 · Saturación temporal' : apiErr?.quotaScope
        ? `429 · ${apiErr.quotaScope.split(' ')[0]}`
        : undefined;

      setBannerError(message);
      appendLog({
        bookNumber: stateRef.current.activeBook,
        agentId,
        agentName,
        thinkingLevel,
        status: 'error',
        scoreLabel,
        message,
        detail,
      });
    },
    [appendLog, phase2ChapterNum]
  );

  // ---------------------------------------------------------------------------
  // GOOGLE DRIVE CLOUD SYNC (Folder: `Libro_Trilogía «Claire y Ethan»`)
  // ---------------------------------------------------------------------------
  const buildDriveSummaryLines = useCallback((target: SagaState): string[] => {
    const active = target.books[target.activeBook];
    const p1 = analyzeBookPhase1Progress(active);
    const val = getBookValidationStats(active);
    const lines = [
      `Carpeta en Google Drive: Mi unidad / ${DRIVE_FOLDER_NAME}`,
      `Archivo único: ${DRIVE_SYNC_FILENAME}`,
      `Libro activo: Libro ${target.activeBook} — «${active.title}»`,
      `Fase 1: ${p1.savedChapters}/${p1.totalChapters || active.targetChapterCount} capítulos de Mini-Libro (${p1.completedBatches}/${p1.totalBatches || 11} lotes)${active.phase1Approved ? ' · Aprobada' : ''}`,
      `Fase 2: ${val.draftedEs} redactados ES · ${val.validated}/${val.total || active.targetChapterCount} validados por el editor`,
    ];
    if (target.editorNotes?.trim()) {
      lines.push(`Directrices globales del editor incluidas (${target.editorNotes.trim().length} caracteres).`);
    }
    if (Array.isArray(target.feedbackHistory) && target.feedbackHistory.length > 0) {
      lines.push(`Historial permanente de feedback del proyecto: ${target.feedbackHistory.length} registro(s) guardado(s).`);
    }
    return lines;
  }, []);

  const syncToDriveIfAuthorized = useCallback(
    async (nextState: SagaState, reasonLabel: string) => {
      const token = getDriveAccessToken();
      if (!token || !driveAutoSyncRef.current) return;

      setDriveSyncing(true);
      try {
        const meta = await uploadCloudBackupFile(token, nextState, undefined, activeUniverseIdRef.current);
        setDriveLastSyncedAt(meta.modifiedTime || new Date().toISOString());
      } catch (err) {
        if (err instanceof DriveAuthExpiredError || err instanceof DriveInsufficientScopeError) {
          setDriveConnected(false);
          setDriveAutoSyncAuthorized(false);
          driveAutoSyncRef.current = false;
          setDrivePermissionError(true);
          setBannerError(err.message);
        } else {
          appendLog({
            bookNumber: nextState.activeBook,
            agentId: 'AGENT_1',
            agentName: 'Google Drive Sync',
            thinkingLevel: 'low',
            status: 'warning',
            message: `No se pudo sincronizar automáticamente (${reasonLabel}): ${err instanceof Error ? err.message : String(err)}. Tu progreso sigue seguro en localStorage.`,
          });
        }
      } finally {
        setDriveSyncing(false);
      }
    },
    [appendLog, phase2ChapterNum]
  );

  const handleConnectGoogleDrive = useCallback(
    async (forceConsent = false) => {
      setBannerError(null);
      setDrivePermissionError(false);
      setDriveConnecting(true);
      try {
        const { user, accessToken } = await signInWithGoogleDrive({ forceConsent });
        setDriveConnected(true);
        setDriveUserEmail(user.email || user.displayName || null);
        setDriveSyncing(true);

      const currentUniverseId = activeUniverseIdRef.current;
      const existingFile = await findCloudBackupFile(accessToken, currentUniverseId);

      if (existingFile) {
        const rawCloudJson = await downloadCloudBackupFile(accessToken, existingFile.id, currentUniverseId);
        const cloudState = parseImportedBackupJson(rawCloudJson);
        const comparison = shouldLoadCloudOverLocal(
          stateRef.current,
          cloudState,
          existingFile.modifiedTime
        );

        if (comparison.loadCloud) {
          // Keep the previous browser snapshot recoverable before loading the project.
          if (JSON.stringify(stateRef.current.books) !== JSON.stringify(cloudState.books) ||
              stateRef.current.editorNotes !== cloudState.editorNotes) {
            window.localStorage.setItem('orquestador_recovery_before_project_reload', JSON.stringify(stateRef.current));
          }
          const activeCloudBook = cloudState.books[cloudState.activeBook];
          const p1 = analyzeBookPhase1Progress(activeCloudBook);
          const val = getBookValidationStats(activeCloudBook);

          const reasonText =
            comparison.reason === 'local-empty'
              ? 'localStorage estaba vacío en este navegador'
              : comparison.reason === 'cloud-more-progress'
                ? 'la carpeta del proyecto contenía progreso más avanzado'
                : 'la versión en la carpeta del proyecto era más reciente';

          const targetFileLabel =
            currentUniverseId === DEFAULT_UNIVERSE_ID
              ? `${DRIVE_FOLDER_NAME}${DRIVE_SYNC_FILENAME}`
              : `data/universes/${currentUniverseId}/state.json`;
          const summary = `Sincronizado desde Carpeta del Proyecto (${targetFileLabel}): Libro ${cloudState.activeBook} · Mini-Libro ${p1.savedChapters}/${p1.totalChapters} · Fase 2 validados ${val.validated}/${val.total} (${reasonText}).`;

          const syncLog: AgentLogEntry = {
            id: makeLogId(),
            timestamp: new Date().toISOString(),
            bookNumber: cloudState.activeBook,
            agentId: 'AGENT_1',
            agentName: 'Sincronización Local · Proyecto',
            model: 'gemini-4-hydrogen',
            thinkingLevel: 'low',
            status: 'success',
            scoreLabel: 'Proyecto → Web',
            message: summary,
          };

          const hydrated: SagaState = {
            ...cloudState,
            logs: [syncLog, ...cloudState.logs].slice(0, 250),
          };

          saveSagaState(hydrated, currentUniverseId);
          stateRef.current = hydrated;
          setState(hydrated);
          setPhase2ChapterNum(val.nextUnlockedChapter);
          setDriveLastSyncedAt(
            new Date(
              Math.max(
                Date.parse(existingFile.modifiedTime || '') || 0,
                Date.parse(hydrated.lastSavedAt || '') || 0,
                Date.now()
              )
            ).toISOString()
          );
          setDriveAutoSyncAuthorized(true);
          driveAutoSyncRef.current = true;
          setImportNotice(summary);

          if (val.allValidated) {
            setActiveTab('phase3');
          } else if (activeCloudBook.phase1Approved) {
            setActiveTab('phase2');
          } else {
            setActiveTab('phase1');
          }
          return;
        }

        // Local state is newer or has more progress: ask explicit confirmation before overwriting Drive file
        pendingDriveUploadRef.current = {
          targetState: stateRef.current,
          existingFileId: existingFile.id,
          reason: 'Sincronización inicial desde este dispositivo',
        };
        setDriveLastSyncedAt(existingFile.modifiedTime || null);
        setDriveConfirmRequest({
          mode: 'overwrite',
          title: 'Actualizar respaldo en Google Drive',
          description: `Ya existe ${DRIVE_SYNC_FILENAME} en tu Google Drive, pero este dispositivo tiene cambios más recientes. Confirma si deseas subir el estado local a la carpeta «${DRIVE_FOLDER_NAME}».`,
          summaryLines: buildDriveSummaryLines(stateRef.current),
          allowEnableAutoSync: true,
          defaultAutoSyncChecked: true,
        });
      } else {
        // First time creating folder + sync file in Drive: ask explicit confirmation
        pendingDriveUploadRef.current = {
          targetState: stateRef.current,
          existingFileId: null,
          reason: 'Creación inicial en Google Drive',
        };
        setDriveConfirmRequest({
          mode: 'create',
          title: 'Crear carpeta y archivo en Google Drive',
          description: `Se creará la carpeta «${DRIVE_FOLDER_NAME}» en la raíz de Mi unidad y dentro el archivo ${DRIVE_SYNC_FILENAME} para sincronizar tu proyecto entre PC y móvil sin tocar localStorage.`,
          summaryLines: buildDriveSummaryLines(stateRef.current),
          allowEnableAutoSync: true,
          defaultAutoSyncChecked: true,
        });
      }
      } catch (err) {
        if (err instanceof DriveAuthExpiredError || err instanceof DriveInsufficientScopeError) {
          setDriveConnected(false);
          setDriveAutoSyncAuthorized(false);
          driveAutoSyncRef.current = false;
          setDrivePermissionError(true);
          setBannerError(err.message);
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
            if (/403|ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient/i.test(msg)) {
              setDriveConnected(false);
              setDriveAutoSyncAuthorized(false);
              driveAutoSyncRef.current = false;
              setDrivePermissionError(true);
            }
            setBannerError(`Google Drive: ${msg}`);
          }
        }
      } finally {
        setDriveConnecting(false);
        setDriveSyncing(false);
      }
    },
    [buildDriveSummaryLines]
  );

  useEffect(() => {
    if (!canAccessProtectedApi) return;
    void handleConnectGoogleDrive(false);
  }, [handleConnectGoogleDrive, canAccessProtectedApi]);

  const handleRemoteSignIn = useCallback(async () => {
    setRemoteAuthLoading(true);
    setRemoteAuthError(null);
    try {
      const user = await signInWithGoogleRemote();
      const probe = await apiFetch('/api/universes', { cache: 'no-store' });
      if (probe.status === 401 || probe.status === 403) {
        const errBody = (await probe.json().catch(() => ({}))) as { error?: string };
        await signOutRemote();
        setRemoteUser(null);
        setRemoteAuthError(
          errBody.error || 'Esta cuenta Google no está autorizada para acceder a este entorno.'
        );
        return;
      }
      setRemoteUser(user);
    } catch (err) {
      setRemoteAuthError(
        err instanceof Error ? err.message : 'No se pudo completar el inicio de sesión con Google.'
      );
    } finally {
      setRemoteAuthLoading(false);
    }
  }, []);

  const handleRemoteSignOut = useCallback(async () => {
    await signOutRemote();
    setRemoteUser(null);
    setSyncConflict(null);
    setBannerError(null);
  }, []);

  const reloadActiveUniverseFromServer = useCallback(async (targetId: UniverseId) => {
    const remote = await loadUniverseStateOrNull(targetId);
    if (!remote) {
      throw new Error(`No existe estado en el servidor para el universo «${targetId}».`);
    }
    const hydrated = parseImportedBackupJson(remote.rawJson);
    saveSagaState(hydrated, targetId);
    stateRef.current = hydrated;
    setState(hydrated);
    const val = getBookValidationStats(hydrated.books[hydrated.activeBook]);
    setPhase2ChapterNum(val.nextUnlockedChapter);
    setDriveLastSyncedAt(remote.modifiedTime || new Date().toISOString());
  }, []);

  const handleCloudSyncReconcile = useCallback(async () => {
    const targetId = activeUniverseIdRef.current;
    setBannerError(null);
    setCloudSyncing(true);
    try {
      if (!getRemoteIdToken() && isFirebaseClientConfigured()) {
        await signInWithGoogleRemote();
      }
      const outcome = await reconcileSyncApi(targetId, 'auto');
      if (outcome.conflict) {
        setSyncConflict({
          universeId: outcome.payload.universeId,
          local: outcome.payload.local,
          remote: outcome.payload.remote,
          message: outcome.payload.message,
        });
        return;
      }
      if (outcome.action === 'pull_remote') {
        await reloadActiveUniverseFromServer(targetId);
        setImportNotice('Sincronización completada: se descargó la versión más reciente desde la nube.');
      } else if (outcome.action === 'push_local') {
        setDriveLastSyncedAt(outcome.remote?.updatedAt || new Date().toISOString());
        setImportNotice('Sincronización completada: tu versión local se subió a la nube.');
      } else {
        setDriveLastSyncedAt(outcome.remote?.updatedAt || new Date().toISOString());
        setImportNotice('Las versiones local y en la nube ya están al día.');
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'No se pudo sincronizar con la nube.');
    } finally {
      setCloudSyncing(false);
    }
  }, [reloadActiveUniverseFromServer]);

  const remoteStartupCheckDoneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authRequired || !remoteUser || remoteAuthLoading) return;
    const sessionKey = `${remoteUser.uid}:${activeUniverseId}`;
    if (remoteStartupCheckDoneRef.current === sessionKey) return;
    remoteStartupCheckDoneRef.current = sessionKey;

    let cancelled = false;
    void (async () => {
      try {
        const status = await fetchSyncStatus(activeUniverseId);
        if (cancelled || !status.configured || !status.remote) return;
        if (status.decision === 'pull_remote') {
          const outcome = await reconcileSyncApi(activeUniverseId, 'pull');
          if (cancelled) return;
          if (!outcome.conflict) {
            await reloadActiveUniverseFromServer(activeUniverseId);
            setImportNotice('Se cargó automáticamente la versión más reciente desde la nube.');
          }
        } else if (status.decision === 'conflict') {
          setSyncConflict({
            universeId: activeUniverseId,
            local: status.local,
            remote: status.remote,
            message:
              'La copia guardada en Firebase es distinta a la del servidor actual. Elige qué versión deseas conservar antes de continuar.',
          });
        }
      } catch {
        // Non-blocking startup probe; user can still click «Sync Nube» manually.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeUniverseId, authRequired, reloadActiveUniverseFromServer, remoteAuthLoading, remoteUser]);

  const handleResolveSyncConflict = useCallback(
    async (direction: 'push' | 'pull') => {
      if (!syncConflict) return;
      setResolvingConflict(direction);
      setBannerError(null);
      try {
        const outcome = await reconcileSyncApi(syncConflict.universeId, direction);
        if (outcome.conflict) {
          setSyncConflict({
            universeId: outcome.payload.universeId,
            local: outcome.payload.local,
            remote: outcome.payload.remote,
            message: outcome.payload.message,
          });
          return;
        }
        if (direction === 'pull') {
          await reloadActiveUniverseFromServer(syncConflict.universeId);
          setImportNotice('Se conservó la versión de la nube y se descargó a este dispositivo (con respaldo previo en recovery/).');
        } else {
          setDriveLastSyncedAt(outcome.remote?.updatedAt || new Date().toISOString());
          setImportNotice('Se subió tu versión local a la nube.');
        }
        setSyncConflict(null);
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : 'No se pudo resolver el conflicto de versiones.');
      } finally {
        setResolvingConflict(null);
      }
    },
    [syncConflict, reloadActiveUniverseFromServer]
  );

  const handleReconnectDrivePermissions = useCallback(async () => {
    setBannerError(null);
    setDrivePermissionError(false);
    setDriveConnected(false);
    setDriveAutoSyncAuthorized(false);
    driveAutoSyncRef.current = false;
    await handleConnectGoogleDrive(true);
  }, [handleConnectGoogleDrive]);

  const handleSaveProjectAfterExport = useCallback(async () => {
    const token = getDriveAccessToken() || 'local-sync-token';
    setDriveSyncing(true);
    try {
      const meta = await uploadCloudBackupFile(token, stateRef.current, undefined, activeUniverseIdRef.current);
      setDriveLastSyncedAt(
        new Date(
          Math.max(
            Date.parse(meta.modifiedTime || '') || 0,
            Date.parse(stateRef.current.lastSavedAt || '') || 0
          )
        ).toISOString()
      );
      setDriveConnected(true);
      if (authRequired || Boolean(getRemoteIdToken())) {
        await handleCloudSyncReconcile();
      }
    } catch (err) {
      setBannerError(
        `Los archivos se descargaron, pero falló el guardado en el proyecto: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setDriveSyncing(false);
    }
  }, [authRequired, handleCloudSyncReconcile]);

  const isProjectSynced = Boolean(
    driveConnected &&
      !driveSyncing &&
      driveLastSyncedAt &&
      (!state.lastSavedAt ||
        Date.parse(driveLastSyncedAt) + 5000 >= Date.parse(state.lastSavedAt))
  );

  const handleManualSaveDrive = useCallback(() => {
    const token = getDriveAccessToken();
    if (!token) {
      handleConnectGoogleDrive();
      return;
    }
    pendingDriveUploadRef.current = {
      targetState: stateRef.current,
      existingFileId: undefined,
      reason: 'Guardado manual solicitado por el editor',
    };
    setDriveConfirmRequest({
      mode: 'manual',
      title: 'Guardar ahora en Google Drive',
      description: `Se actualizará el archivo ${DRIVE_SYNC_FILENAME} dentro de la carpeta «${DRIVE_FOLDER_NAME}» con todo tu progreso actual (Biblia, Crónicas, Escaleta, Mini-Libro, Capítulos de Fase 2, Ensamblaje de Fase 3 y Feedback del Editor).`,
      summaryLines: buildDriveSummaryLines(stateRef.current),
      allowEnableAutoSync: !driveAutoSyncRef.current,
      defaultAutoSyncChecked: true,
    });
  }, [buildDriveSummaryLines, handleConnectGoogleDrive]);

  const handleConfirmDriveUpload = useCallback(
    async (enableAutoSync: boolean) => {
      const pending = pendingDriveUploadRef.current;
      const token = getDriveAccessToken();
      if (!pending || !token) {
        setDriveConfirmRequest(null);
        pendingDriveUploadRef.current = null;
        return;
      }

      setDriveSyncing(true);
      try {
        const meta = await uploadCloudBackupFile(token, pending.targetState, pending.existingFileId, activeUniverseIdRef.current);
        setDriveLastSyncedAt(
          new Date(
            Math.max(
              Date.parse(meta.modifiedTime || '') || 0,
              Date.parse(pending.targetState.lastSavedAt || '') || 0
            )
          ).toISOString()
        );
        // Always mirror the active drafted chapter's PDF + Word into libros/ (no browser download popup)
        const activeBk = pending.targetState.books[pending.targetState.activeBook];
        const activeCh = activeBk?.chapters.find((c) => c.number === phase2ChapterNum);
        if (activeCh?.versions.ES?.text?.trim()) {
          await Promise.allSettled([
            exportPhase2ChapterPdf(activeBk, activeCh, 'ES', { mirrorOnly: true }),
            exportPhase2ChapterDocx(activeBk, activeCh, 'ES', { mirrorOnly: true }),
          ]);
        }
        if (enableAutoSync) {
          setDriveAutoSyncAuthorized(true);
          driveAutoSyncRef.current = true;
        }
        const shouldAutoSyncCloud = authRequired || Boolean(getRemoteIdToken());
        if (shouldAutoSyncCloud) {
          await handleCloudSyncReconcile();
        }
        setDriveConfirmRequest(null);
        pendingDriveUploadRef.current = null;

        setImportNotice(
          shouldAutoSyncCloud
            ? `Guardado confirmado y sincronizado con la nube (${DRIVE_SYNC_FILENAME}).`
            : `Guardado en local (${DRIVE_SYNC_FILENAME}). Pulsa «Sync Nube» cuando quieras subirlo a Firebase.`
        );
        appendLog({
          bookNumber: pending.targetState.activeBook,
          agentId: 'AGENT_1',
          agentName: 'Google Drive · Sincronización',
          thinkingLevel: 'low',
          status: 'success',
          scoreLabel: 'Drive OK',
          message: `${pending.reason}: guardado en «${DRIVE_FOLDER_NAME}/${DRIVE_SYNC_FILENAME}».`,
        });
      } catch (err) {
        if (err instanceof DriveAuthExpiredError || err instanceof DriveInsufficientScopeError) {
          setDriveConnected(false);
          setDriveAutoSyncAuthorized(false);
          driveAutoSyncRef.current = false;
          setDrivePermissionError(true);
          setDriveConfirmRequest(null);
          pendingDriveUploadRef.current = null;
        }
        setBannerError(err instanceof Error ? err.message : String(err));
      } finally {
        setDriveSyncing(false);
      }
    },
    [appendLog, authRequired, handleCloudSyncReconcile, phase2ChapterNum]
  );

  const handleCancelDriveConfirm = useCallback(() => {
    setDriveConfirmRequest(null);
    pendingDriveUploadRef.current = null;
  }, []);

  const handleDisconnectGoogleDrive = useCallback(async () => {
    try {
      await signOutGoogleDrive();
    } finally {
      setDriveConnected(false);
      setDriveUserEmail(null);
      setDriveLastSyncedAt(null);
      setDriveAutoSyncAuthorized(false);
      driveAutoSyncRef.current = false;
    }
  }, []);

  // ---------------------------------------------------------------------------
  // MULTI-UNIVERSE SWITCHER & CREATOR (L0/L1 index -> lazy L2 state load)
  // ---------------------------------------------------------------------------
  const handleSelectUniverse = useCallback(
    async (targetId: UniverseId) => {
      if (!targetId || targetId === activeUniverseIdRef.current || universeSwitching) return;
      if (isBusy) {
        setBannerError(
          'Hay una operación editorial en curso. Espera a que termine o detenla antes de cambiar de universo.'
        );
        return;
      }

      const prevId = activeUniverseIdRef.current;
      setBannerError(null);
      setUniverseSwitching(true);

      try {
        // Persist current universe cleanly before switching (never lose unsaved work)
        saveSagaState(stateRef.current, prevId);
        if (driveAutoSyncRef.current) {
          const token = getDriveAccessToken();
          if (token) {
            await uploadCloudBackupFile(token, stateRef.current, undefined, prevId);
          }
        }

        // Lazy-load target universe L2 state from server (distinguishes 404 from 5xx/network errors)
        const remote = await loadUniverseStateOrNull(targetId);
        let nextState: SagaState;
        let syncedAt: string | null = null;

        if (remote) {
          nextState = parseImportedBackupJson(remote.rawJson);
          syncedAt = remote.modifiedTime || new Date().toISOString();
        } else if (targetId === DEFAULT_UNIVERSE_ID) {
          nextState = loadSagaState(targetId);
        } else {
          throw new Error(
            `El universo «${targetId}» no tiene archivo de estado en el servidor (404). No se ha cargado ningún otro universo.`
          );
        }

        // Update universe ref BEFORE setState so the persistence effect targets the new universe
        activeUniverseIdRef.current = targetId;
        setActiveExportUniverseId(targetId);
        setActiveUniverseId(targetId);
        saveSagaState(nextState, targetId);
        stateRef.current = nextState;
        setState(nextState);
        setDocumentAudit(null);
        setDriveLastSyncedAt(syncedAt);

        const activeBookState = nextState.books[nextState.activeBook];
        const val = getBookValidationStats(activeBookState);
        setPhase2ChapterNum(val.nextUnlockedChapter);

        if (val.allValidated) {
          setActiveTab('phase3');
        } else if (activeBookState.phase1Approved) {
          setActiveTab('phase2');
        } else {
          setActiveTab('phase1');
        }

        const entry = universeIndex.find((u) => u.id === targetId);
        setImportNotice(
          `Universo activo: «${entry?.name || targetId}» (${targetId}). Datos aislados y cargados bajo demanda.`
        );
      } catch (err) {
        setBannerError(
          `No se pudo cambiar de universo sin riesgo de perder cambios: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setUniverseSwitching(false);
      }
    },
    [isBusy, universeIndex, universeSwitching]
  );

  const handleCreateUniverse = useCallback(
    async (dto: CreateUniverseDto) => {
      if (isBusy) {
        throw new Error(
          'Hay una operación editorial en curso. Espera a que termine antes de crear otro universo.'
        );
      }
      setUniverseCreating(true);
      try {
        // Flush previous universe cleanly BEFORE creating/entering the new one
        const prevId = activeUniverseIdRef.current;
        saveSagaState(stateRef.current, prevId);
        if (driveAutoSyncRef.current) {
          const token = getDriveAccessToken();
          if (token) {
            await uploadCloudBackupFile(token, stateRef.current, undefined, prevId);
          }
        }

        const created = await createUniverseApi(dto);
        const refreshed = await refreshUniverseIndex();
        if (refreshed.length === 0) {
          setUniverseIndex((prev) => [...prev, created.universe]);
        }

        const rawJson = await downloadCloudBackupFile(
          'local-sync-token',
          `local-sync-file:${created.universe.id}`,
          created.universe.id
        );
        const freshState = parseImportedBackupJson(rawJson);

        activeUniverseIdRef.current = created.universe.id;
        setActiveExportUniverseId(created.universe.id);
        setActiveUniverseId(created.universe.id);
        saveSagaState(freshState, created.universe.id);
        stateRef.current = freshState;
        setState(freshState);
        setDocumentAudit(null);
        setPhase2ChapterNum(1);
        setActiveTab('bible');
        setDriveLastSyncedAt(new Date().toISOString());
        setImportNotice(
          `Universo «${created.universe.name}» (${created.universe.id}) creado con reglas editoriales universales heredadas y 0 capítulos ficticios.`
        );
      } finally {
        setUniverseCreating(false);
      }
    },
    [isBusy, refreshUniverseIndex]
  );

  // ---------------------------------------------------------------------------
  // STATE MUTATORS (Bible, Chronicles, Shared Universe, Backup, Feedback, Volume)
  // ---------------------------------------------------------------------------
  const handleBookChange = (bookNumber: BookNumber) => {
    setState((prev) => ({ ...prev, activeBook: bookNumber }));
    setPhase2ChapterNum(getBookValidationStats(stateRef.current.books[bookNumber]).nextUnlockedChapter);
    setBannerError(null);
  };

  const getEffectiveEditorNotes = (
    targetState: SagaState,
    overrideCurrentNotes?: string
  ): string => {
    const currentNotes =
      overrideCurrentNotes !== undefined ? overrideCurrentNotes : targetState.editorNotes || '';
    return composeCumulativeEditorNotes(currentNotes, targetState.feedbackHistory);
  };

  const handleSaveEditorNotes = (notes: string) => {
    const bn = stateRef.current.activeBook;
    const nextHistory = appendFeedbackRecord(stateRef.current.feedbackHistory, {
      scope: 'global',
      bookNumber: bn,
      text: notes,
    });
    const nextState: SagaState = {
      ...stateRef.current,
      editorNotes: notes,
      feedbackHistory: nextHistory,
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, 'Feedback global del editor');
  };

  const handleSaveChapterFeedback = (chapterNumber: number, feedback: string) => {
    const bn = stateRef.current.activeBook;
    const nextHistory = appendFeedbackRecord(stateRef.current.feedbackHistory, {
      scope: 'chapter',
      bookNumber: bn,
      chapterNumber,
      text: feedback,
    });
    const nextState: SagaState = {
      ...stateRef.current,
      feedbackHistory: nextHistory,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...stateRef.current.books[bn],
          chapters: stateRef.current.books[bn].chapters.map((c) =>
            c.number === chapterNumber ? { ...c, chapterFeedback: feedback } : c
          ),
        },
      },
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, `Feedback del Capítulo ${chapterNumber}`);
  };

  const handleToggleFeedbackHistoryActive = (recordId: string) => {
    const nextHistory = (stateRef.current.feedbackHistory || []).map((rec) =>
      rec.id === recordId && rec.scope === 'global'
        ? { ...rec, activeInSaga: rec.activeInSaga === false ? true : false }
        : rec
    );
    const nextState: SagaState = {
      ...stateRef.current,
      feedbackHistory: nextHistory,
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, 'Actualización de historial de feedback');
  };

  const handleDeleteFeedbackHistoryEntry = (recordId: string) => {
    const nextHistory = (stateRef.current.feedbackHistory || []).filter(
      (rec) => rec.id !== recordId
    );
    const nextState: SagaState = {
      ...stateRef.current,
      feedbackHistory: nextHistory,
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, 'Limpieza de historial de feedback');
  };

  /**
   * Called immediately after Phase 1 PDF export succeeds: archives any applied editorNotes
   * permanently into feedbackHistory + book.phase1AppliedFeedback and clears the input box
   * so it stays clean and never causes confusion with future feedback rounds.
   */
  const handleAfterPhase1PdfExported = () => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const currentText = (stateRef.current.editorNotes || '').trim();
    if (!currentText) return;

    const existingSnap = book.phase1AppliedFeedback;
    // If a brand-new feedback was written AFTER the last applied snapshot and hasn't been regenerated yet,
    // keep it in the input box so the user doesn't lose an unapplied draft.
    if (existingSnap?.text?.trim() && existingSnap.text.trim() !== currentText) {
      return;
    }

    const now = new Date().toISOString();
    const priorActiveGlobalsCount = (stateRef.current.feedbackHistory || []).filter(
      (r) =>
        r.scope === 'global' &&
        r.activeInSaga !== false &&
        r.text.trim() &&
        !currentText.includes(r.text.trim())
    ).length;

    const ensuredSnapshot: AppliedFeedbackSnapshot = existingSnap?.text?.trim()
      ? existingSnap
      : {
          text: currentText,
          appliedAt: now,
          revisionNumber: 1,
          bookNumber: bn,
          cumulativeCount: priorActiveGlobalsCount,
        };

    const nextHistory = appendFeedbackRecord(stateRef.current.feedbackHistory, {
      scope: 'global',
      bookNumber: bn,
      text: currentText,
      appliedAt: ensuredSnapshot.appliedAt,
      revisionNumber: ensuredSnapshot.revisionNumber,
    });

    const nextState: SagaState = {
      ...stateRef.current,
      editorNotes: '',
      feedbackHistory: nextHistory,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...book,
          phase1AppliedFeedback: ensuredSnapshot,
        },
      },
      lastSavedAt: now,
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, `PDF Fase 1 exportado (Feedback #${ensuredSnapshot.revisionNumber} archivado)`);
  };

  const handleUpdateBible = (newBible: string, sourceName: string) => {
    setState((prev) => ({ ...prev, bible: newBible, bibleSourceName: sourceName }));
  };

  const handleUpdateChronicle = (bookNumber: BookNumber, updatedText: string) => {
    setState((prev) => {
      const existing = prev.chronicles[bookNumber];
      if (!existing) return prev;
      return {
        ...prev,
        chronicles: {
          ...prev.chronicles,
          [bookNumber]: {
            ...existing,
            chronicleMarkdown: updatedText,
          },
        },
      };
    });
  };

  const handleExportBackup = () => {
    exportSagaBackupJson(stateRef.current);
  };

  const handleAddManualSeed = (
    seed: Omit<ParallelCharacterSeed, 'id' | 'sourceAgent' | 'updatedAt'>
  ) => {
    const newSeed: ParallelCharacterSeed = {
      ...seed,
      id: `seed-manual-${Date.now().toString(36)}`,
      sourceAgent: 'MANUAL',
      updatedAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      sharedUniverseSeeds: mergeParallelSeeds(prev.sharedUniverseSeeds, [newSeed]),
    }));
  };

  const handleDeleteSeed = (id: string) => {
    setState((prev) => ({
      ...prev,
      sharedUniverseSeeds: prev.sharedUniverseSeeds.filter((s) => s.id !== id),
    }));
  };

  const handleImportBackup = (rawJson: string, fileName?: string) => {
    const imported = parseImportedBackupJson(rawJson);
    const activeBookState = imported.books[imported.activeBook];
    const progress = analyzeBookPhase1Progress(activeBookState);

    const escaletaTag = progress.isEscaletaCertified10
      ? 'Escaleta 10/10'
      : progress.hasEscaleta
        ? `Escaleta (${progress.totalChapters} caps)`
        : 'Sin escaleta aún';

    const batchTag = progress.hasEscaleta
      ? `Lotes ${progress.completedBatches}/${progress.totalBatches} completados (${progress.savedChapters}/${progress.totalChapters} capítulos)`
      : '0 capítulos generados';

    const nextHint =
      progress.canResumeMiniBook && progress.nextBatchNumber
        ? ` · Listo para reanudar desde Lote ${progress.nextBatchNumber}/${progress.totalBatches}`
        : progress.isAllMiniBookComplete && progress.isEscaletaCertified10
          ? ' · Mini-Libro completo recuperado'
          : '';

    const recoverySummary = `Backup cargado${fileName ? ` (${fileName})` : ''}: Libro ${imported.activeBook} · ${escaletaTag} + ${batchTag}${nextHint}`;

    const recoveryLog: AgentLogEntry = {
      id: makeLogId(),
      timestamp: new Date().toISOString(),
      bookNumber: imported.activeBook,
      agentId: 'AGENT_1',
      agentName: 'Recuperación de Backup (.json)',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'low',
      status: 'success',
      scoreLabel: progress.hasEscaleta
        ? `${progress.completedBatches}/${progress.totalBatches} lotes`
        : 'Cargado',
      message: recoverySummary,
    };

    const hydratedState: SagaState = {
      ...imported,
      logs: [recoveryLog, ...imported.logs].slice(0, 250),
    };

    // Persist immediately to localStorage and sync stateRef before redirecting to main view
    saveSagaState(hydratedState, activeUniverseIdRef.current);
    stateRef.current = hydratedState;
    setState(hydratedState);
    setPhase2ChapterNum(getBookValidationStats(activeBookState).nextUnlockedChapter);
    setBannerError(null);
    setImportNotice(recoverySummary);
    setActiveTab('phase1');
    void syncToDriveIfAuthorized(hydratedState, 'Backup JSON importado');
  };

  const handleChangeTargetChapterCount = (count: number) => {
    const bn = stateRef.current.activeBook;
    setState((prev) => ({
      ...prev,
      books: {
        ...prev.books,
        [bn]: {
          ...prev.books[bn],
          targetChapterCount: count,
        },
      },
    }));
  };

  // ---------------------------------------------------------------------------
  // PHASE 1: 44-Chapter Escaleta + 10/10 Audit Loop -> Sequential Batched Mini-Libro
  // (~500–600 words / ~2 pages per chapter) -> Final 10/10 Certification
  // ---------------------------------------------------------------------------
  const runPhase1Loop = async (
    startFromExisting: boolean,
    forceFreshWithFeedback = false,
    editorNotesOverride?: string
  ) => {
    if (
      editorNotesOverride !== undefined &&
      editorNotesOverride !== (stateRef.current.editorNotes || '')
    ) {
      handleSaveEditorNotes(editorNotesOverride);
    }

    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const targetCount = book.targetChapterCount || 44;
    const priorChronicles = getPriorChronicles(stateRef.current, bn);

    // Snapshot the exact latest feedback being applied in this Phase 1 run so the UI above
    // "Exportar Dossier Fase 1 en PDF" shows clearly which feedback this PDF incorporates.
    const runAppliedFeedbackText = (stateRef.current.editorNotes || '').trim();
    const prevAppliedRev = book.phase1AppliedFeedback?.revisionNumber || 0;
    const priorActiveGlobalsCount = (stateRef.current.feedbackHistory || []).filter(
      (r) =>
        r.scope === 'global' &&
        r.activeInSaga !== false &&
        r.text.trim() &&
        (!runAppliedFeedbackText || !runAppliedFeedbackText.includes(r.text.trim()))
    ).length;
    const shouldIncrementRev = Boolean(
      runAppliedFeedbackText &&
        (forceFreshWithFeedback ||
          runAppliedFeedbackText !== (book.phase1AppliedFeedback?.text || '').trim())
    );
    const runAppliedSnapshot: AppliedFeedbackSnapshot | undefined = runAppliedFeedbackText
      ? {
          text: runAppliedFeedbackText,
          appliedAt: new Date().toISOString(),
          revisionNumber: shouldIncrementRev ? prevAppliedRev + 1 : Math.max(1, prevAppliedRev),
          bookNumber: bn,
          cumulativeCount: priorActiveGlobalsCount,
        }
      : book.phase1AppliedFeedback;

    const signal = beginOperation(
      forceFreshWithFeedback
        ? `Fase 1 · Libro ${bn}: Re-generando muestra completa con Feedback Global del Editor`
        : `Fase 1 · Libro ${bn}: Escaleta (${targetCount} caps) + Mini-Libro (~2 págs/cap) · Bucle 10/10`
    );

    try {
      // STRICT NON-DESTRUCTIVE RESUME unless the user explicitly clicked & confirmed
      // «Re-generar Muestra Completa con mi Feedback Global».
      const initialProgress = analyzeBookPhase1Progress(book);
      const hasSavedProgress = initialProgress.hasEscaleta;
      const effectiveResume = !forceFreshWithFeedback && (startFromExisting || hasSavedProgress);

      let currentOverviewEs = effectiveResume || forceFreshWithFeedback ? book.miniBookOverviewEs || '' : '';
      let currentChapters: ChapterData[] =
        effectiveResume || forceFreshWithFeedback ? [...book.chapters] : [];

      // Detect already-certified Escaleta (10/10) OR any saved Mini-Libro chapters and skip Escaleta with 0 tokens
      let escaletaCertified = Boolean(effectiveResume && initialProgress.isEscaletaCertified10);

      if (forceFreshWithFeedback) {
        appendLog({
          bookNumber: bn,
          agentId: 'AGENT_1',
          agentName: 'Re-generación de Muestra con Feedback',
          thinkingLevel: 'medium',
          status: 'warning',
          message: `Iniciando re-generación completa de Fase 1 (Libro ${bn}) aplicando el Feedback Global del Editor. Se detendrá ante el editor antes de abrir Fase 2.`,
        });
      }

      if (escaletaCertified && initialProgress.nextBatchNumber !== null) {
        setActiveOpLabel(
          `Reanudando Mini-Libro desde Lote ${initialProgress.nextBatchNumber}/${initialProgress.totalBatches} · ${initialProgress.savedChapters}/${initialProgress.totalChapters} caps guardados...`
        );
      }

      let lastFeedback: { agent2A?: AuditReport; agent2B?: AuditReport } | undefined =
        effectiveResume && book.phase1Audit
          ? {
              agent2A: book.phase1Audit.agent2A,
              agent2B: book.phase1Audit.agent2B,
            }
          : undefined;

      let madeAnyApiCall = false;

      // -----------------------------------------------------------------------
      // STAGE 1 & 2: Escaleta (44 Chapters) + Unified Audit 2A/2B (max 2 iter)
      // -----------------------------------------------------------------------
      const MAX_ESCALETA_ITER = 2;
      if (!escaletaCertified) {
        for (let iteration = 1; iteration <= MAX_ESCALETA_ITER; iteration++) {
          if (signal.aborted) return;

          if (madeAnyApiCall) {
            await waitRpmCooldown(`Iteración ${iteration}/${MAX_ESCALETA_ITER} · Agente 1 (Escaleta)`, signal, true);
          }

          setPhase1Progress({
            stage: 'escaleta',
            iteration,
            maxIterations: MAX_ESCALETA_ITER,
            batchCurrent: 0,
            batchTotal: Math.ceil(targetCount / MINIBOOK_BATCH_SIZE),
            chaptersCompleted: 0,
            chaptersTotal: targetCount,
            statusMessage: `Iteración ${iteration}/${MAX_ESCALETA_ITER} · Agente 1 dimensionando ${targetCount} capítulos (${Math.ceil(targetCount / 2)} Claire / ${Math.floor(targetCount / 2)} Ethan)...`,
          });
          setActiveOpLabel(
            `Iteración ${iteration}/${MAX_ESCALETA_ITER} · Agente 1 (medium) construyendo Escaleta de ${targetCount} capítulos...`
          );

          const log1Id = appendLog({
            bookNumber: bn,
            agentId: 'AGENT_1',
            agentName: 'Agente 1 · Arquitecto',
            thinkingLevel: 'medium',
            iteration,
            status: 'running',
            message:
              iteration === 1 && !startFromExisting
                ? `Dimensionando ${targetCount} capítulos (~420 págs · 2.400–2.600 pal./cap) del Libro ${bn}...`
                : `Aplicando correcciones de 2A/2B para afinar la Escaleta (${targetCount} caps)...`,
          });

          const compactPreviousEscaleta =
            currentChapters.length > 0
              ? {
                  miniBookOverviewEs: currentOverviewEs.slice(0, 1200),
                  chapters: currentChapters.map((c) => ({
                    number: c.number,
                    title: c.title,
                    pov: c.pov,
                    timePlane: c.timePlane,
                    synopsis: c.synopsis,
                    microStory: c.microStory,
                    foreshadowingSeed: c.foreshadowingSeed,
                    parallelCharacterNote: c.parallelCharacterNote,
                  })),
                }
              : undefined;

          const escResp = await editorialApi.architectEscaleta(
            {
              bible: stateRef.current.bible,
              chronicles: priorChronicles,
              sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
              bookNumber: bn,
              bookTitle: book.title,
              targetChapterCount: targetCount,
              previousEscaleta: compactPreviousEscaleta,
              auditFeedback: lastFeedback,
              editorNotes: getEffectiveEditorNotes(stateRef.current),
            },
            signal
          );
          madeAnyApiCall = true;

          currentOverviewEs = escResp.miniBookOverviewEs || '';
          const prevByNum = new Map<number, ChapterData>(
            stateRef.current.books[bn].chapters.map((c) => [c.number, c])
          );

          currentChapters = escResp.chapters.map((ch) => {
            const existing = forceFreshWithFeedback ? undefined : prevByNum.get(ch.number);
            return {
              ...ch,
              miniBookExcerpts: existing?.miniBookExcerpts,
              detailedOutline: existing?.detailedOutline,
              outlineAudit: existing?.outlineAudit,
              versions: existing?.versions || {},
              humanValidated: existing?.humanValidated,
              humanValidatedAt: existing?.humanValidatedAt,
              chapterFeedback: existing?.chapterFeedback,
            };
          });

          const incomingSeeds = Array.isArray(escResp.parallelSeeds) ? escResp.parallelSeeds : [];

          setState((prev) => {
            const appliedNow = new Date().toISOString();
            const stampedSnapshot = runAppliedSnapshot
              ? { ...runAppliedSnapshot, appliedAt: appliedNow }
              : prev.books[bn].phase1AppliedFeedback;
            const nextHistory = runAppliedFeedbackText
              ? appendFeedbackRecord(prev.feedbackHistory, {
                  scope: 'global',
                  bookNumber: bn,
                  text: runAppliedFeedbackText,
                  appliedAt: appliedNow,
                  revisionNumber: stampedSnapshot?.revisionNumber,
                })
              : prev.feedbackHistory;
            return {
              ...prev,
              feedbackHistory: nextHistory,
              sharedUniverseSeeds:
                incomingSeeds.length > 0
                  ? mergeParallelSeeds(prev.sharedUniverseSeeds, incomingSeeds)
                  : prev.sharedUniverseSeeds,
              books: {
                ...prev.books,
                [bn]: {
                  ...prev.books[bn],
                  miniBookOverviewEs: currentOverviewEs,
                  chapters: currentChapters,
                  phase1Approved: false,
                  phase1AppliedFeedback: stampedSnapshot,
                },
              },
            };
          });

          updateLog(log1Id, {
            status: 'success',
            model: escResp.usage?.model,
            usage: escResp.usage,
            message: `Escaleta de ${currentChapters.length} capítulos generada (${currentChapters.filter((c) => c.pov === 'Claire').length} Claire / ${currentChapters.filter((c) => c.pov === 'Ethan').length} Ethan) + ${incomingSeeds.length} semillas de universo compartido${runAppliedSnapshot ? ` · [Con Feedback #${runAppliedSnapshot.revisionNumber}]` : ''}.`,
          });

          if (signal.aborted) return;

          // Mandatory 25s safety pause before firing unified 2A/2B audit
          await waitRpmCooldown(`Iteración ${iteration}/${MAX_ESCALETA_ITER} · Auditoría Unificada 2A/2B`, signal, true);

          // Step B: Unified Single-Call Audit 2A & 2B on Escaleta (Flash-Lite · LOW)
          setPhase1Progress({
            stage: 'audit-escaleta',
            iteration,
            maxIterations: MAX_ESCALETA_ITER,
            batchCurrent: 0,
            batchTotal: Math.ceil(currentChapters.length / MINIBOOK_BATCH_SIZE),
            chaptersCompleted: 0,
            chaptersTotal: currentChapters.length,
            statusMessage: `Iteración ${iteration}/${MAX_ESCALETA_ITER} · Auditoría Unificada 2A/2B (Flash-Lite · low) revisando Escaleta de ${currentChapters.length} capítulos...`,
          });
          setActiveOpLabel(
            `Iteración ${iteration}/${MAX_ESCALETA_ITER} · Auditoría Unificada 2A/2B (Flash-Lite · low) revisando Escaleta...`
          );

          const log2Id = appendLog({
            bookNumber: bn,
            agentId: 'AGENT_2A',
            agentName: 'Agentes 2A y 2B · Auditoría Unificada',
            thinkingLevel: 'low',
            model: 'gemini-3.1-flash-lite',
            iteration,
            status: 'running',
            message: `Auditando continuidad «Claire y Ethan», Dual POV estricto, ética slow burn y calidez humana (1 llamada ligera)...`,
          });

          const subjectDigest = `PRÓLOGO EDITORIAL:\n${currentOverviewEs}\n\nESCALETA (${currentChapters.length} CAPÍTULOS):\n${currentChapters
            .map(
              (c) =>
                `Cap ${c.number} [${c.pov}] (${c.timePlane}, ${c.targetWords} pal.) "${c.title}": ${c.synopsis} | Microhistoria: ${c.microStory} | Siembra: ${c.foreshadowingSeed}${c.parallelCharacterNote ? ` | Universo: ${c.parallelCharacterNote}` : ''}`
            )
            .join('\n')}`;

          const auditResp = await editorialApi.audit2A2B(
            {
              bible: stateRef.current.bible,
              chronicles: priorChronicles,
              sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
              bookNumber: bn,
              bookTitle: book.title,
              targetType: 'escaleta',
              priorChaptersSummary: '',
              subjectContent: subjectDigest,
              iteration,
              editorNotes: getEffectiveEditorNotes(stateRef.current),
            },
            signal
          );
          madeAnyApiCall = true;

          const combinedAudit: DoubleAuditResult = {
            agent2A: auditResp.agent2A,
            agent2B: auditResp.agent2B,
            bothCertified: auditResp.bothCertified,
            iterations: iteration,
          };

          setState((prev) => ({
            ...prev,
            books: {
              ...prev.books,
              [bn]: {
                ...prev.books[bn],
                phase1Audit: combinedAudit,
              },
            },
          }));

          const detailText = [
            `[2A Continuidad/POV/Ética: ${auditResp.agent2A.score}/10]`,
            auditResp.agent2A.diagnosis,
            auditResp.agent2A.corrections.length
              ? `Correcciones 2A:\n- ${auditResp.agent2A.corrections.join('\n- ')}`
              : 'Sin correcciones pendientes.',
            '',
            `[2B Calidez/Imprevisibilidad: ${auditResp.agent2B.score}/10]`,
            auditResp.agent2B.diagnosis,
            auditResp.agent2B.corrections.length
              ? `Correcciones 2B:\n- ${auditResp.agent2B.corrections.join('\n- ')}`
              : 'Sin correcciones pendientes.',
          ].join('\n');

          const meetsEarlyProceedGate =
            auditResp.bothCertified ||
            (auditResp.agent2A.score >= 8 && auditResp.agent2B.score >= 6);
          const meetsFinalIterationProceedGate =
            iteration === MAX_ESCALETA_ITER && currentChapters.length > 0;
          const canProceedToMiniBook = meetsEarlyProceedGate || meetsFinalIterationProceedGate;

          updateLog(log2Id, {
            status: canProceedToMiniBook ? 'success' : 'warning',
            model: auditResp.usage?.model,
            usage: auditResp.usage,
            scoreLabel: `2A: ${auditResp.agent2A.score}/10 · 2B: ${auditResp.agent2B.score}/10`,
            message: auditResp.bothCertified
              ? `Escaleta certificada 10/10 en 2A y 2B. Iniciando redacción automática del Mini-Libro en lotes (~2 págs/cap)...`
              : canProceedToMiniBook
                ? `Escaleta validada (${auditResp.agent2A.score}/10 en 2A · ${auditResp.agent2B.score}/10 en 2B). Avanzando automáticamente a la redacción del Mini-Libro en lotes...`
                : `Ajuste menor solicitado (${auditResp.agent2A.score}/10 en 2A · ${auditResp.agent2B.score}/10 en 2B). Reenviando al Agente 1 (iteración ${iteration + 1}/${MAX_ESCALETA_ITER})...`,
            detail: detailText,
          });

          if (canProceedToMiniBook) {
            escaletaCertified = true;
            break;
          }

          lastFeedback = {
            agent2A: auditResp.agent2A,
            agent2B: auditResp.agent2B,
          };
        }
      }

      if (!escaletaCertified || signal.aborted) {
        return;
      }

      // -----------------------------------------------------------------------
      // STAGE 3: Sequential Batched Mini-Libro Generation (~500–600 words/cap)
      // Strict non-destructive resume: skips ALL saved chapters/batches with 0 tokens
      // and sends ONLY Bible + current batch Escaleta rows + brief closing of chapter N-1
      // -----------------------------------------------------------------------
      const sortedChapters = [...currentChapters].sort((a, b) => a.number - b.number);
      const totalChapters = sortedChapters.length;
      const totalBatches = Math.ceil(totalChapters / MINIBOOK_BATCH_SIZE);
      let completedCount = sortedChapters.filter((c) => Boolean(c.miniBookExcerpts?.ES?.trim())).length;
      let loggedResumeBanner = false;

      for (let b = 0; b < totalBatches; b++) {
        if (signal.aborted) return;

        const slice = sortedChapters.slice(
          b * MINIBOOK_BATCH_SIZE,
          (b + 1) * MINIBOOK_BATCH_SIZE
        );

        // Find ONLY the chapters missing their Mini-Libro excerpt in this batch
        const missingInSlice = slice.filter((c) => !c.miniBookExcerpts?.ES?.trim());
        if (missingInSlice.length === 0) {
          continue;
        }

        const firstNum = missingInSlice[0].number;
        const lastNum = missingInSlice[missingInSlice.length - 1].number;

        // Build ONLY the brief closing summary of the immediately preceding chapter (firstNum - 1)
        const immediatelyPrevChapter =
          firstNum > 1 ? currentChapters.find((c) => c.number === firstNum - 1) : undefined;
        const prevExcerptText = immediatelyPrevChapter?.miniBookExcerpts?.ES?.trim() || '';
        const previousChapterClosing = immediatelyPrevChapter
          ? prevExcerptText
            ? `Cierre breve del Cap. ${immediatelyPrevChapter.number} [${immediatelyPrevChapter.pov}] "${immediatelyPrevChapter.title}": ${prevExcerptText.slice(-260).replace(/\s+/g, ' ').trim()}`
            : `Cierre breve del Cap. ${immediatelyPrevChapter.number} [${immediatelyPrevChapter.pov}] "${immediatelyPrevChapter.title}": ${immediatelyPrevChapter.synopsis.slice(0, 220)}`
          : '';

        if (effectiveResume && completedCount > 0 && !loggedResumeBanner) {
          loggedResumeBanner = true;
          appendLog({
            bookNumber: bn,
            agentId: 'AGENT_1',
            agentName: 'Reanudación Exacta · Mini-Libro',
            thinkingLevel: 'medium',
            status: 'success',
            scoreLabel: `Lote ${b + 1}/${totalBatches} · ${completedCount}/${totalChapters}`,
            message: `Reanudando desde Lote ${b + 1}/${totalBatches} · Capítulos ${completedCount}/${totalChapters} ya guardados y aprovechados (0 tokens gastados en lo previo).`,
          });
        }

        // Mandatory 25-second safety pause before each sequential batch after a prior API call
        if (madeAnyApiCall) {
          setPhase1Progress({
            stage: 'minibook-batch',
            iteration: 1,
            maxIterations: 3,
            batchCurrent: b + 1,
            batchTotal: totalBatches,
            chaptersCompleted: completedCount,
            chaptersTotal: totalChapters,
            statusMessage: `Pausa de seguridad (${RPM_COOLDOWN_SECONDS}s) · Lote ${b + 1}/${totalBatches} · Capítulos ${completedCount}/${totalChapters} ya guardados y aprovechados...`,
          });
          await waitRpmCooldown(
            `Lote ${b + 1}/${totalBatches} (Capítulos ${firstNum}–${lastNum})`,
            signal,
            true
          );
        }

        setPhase1Progress({
          stage: 'minibook-batch',
          iteration: 1,
          maxIterations: 3,
          batchCurrent: b + 1,
          batchTotal: totalBatches,
          chaptersCompleted: completedCount,
          chaptersTotal: totalChapters,
          statusMessage:
            completedCount > 0
              ? `Reanudando desde Lote ${b + 1}/${totalBatches} · Capítulos ${completedCount}/${totalChapters} ya guardados y aprovechados (redactando Caps. ${firstNum}–${lastNum})...`
              : `Mini-Libro en lotes · Lote ${b + 1}/${totalBatches} (Capítulos ${firstNum}–${lastNum} · ~500–600 pal./cap)...`,
        });
        setActiveOpLabel(
          `Lote ${b + 1}/${totalBatches} · Capítulos ${completedCount}/${totalChapters} guardados · Redactando Caps. ${firstNum}–${lastNum}...`
        );

        const batchLogId = appendLog({
          bookNumber: bn,
          agentId: 'AGENT_1',
          agentName: `Agente 1 · Mini-Libro Lote ${b + 1}/${totalBatches}`,
          thinkingLevel: 'low',
          status: 'running',
          message: `Redactando extractos narrativos (~2 páginas/cap) para Capítulos ${firstNum}–${lastNum} (modo ahorro · thinking low)...`,
        });

        const batchResp = await editorialApi.minibookBatch(
          {
            bible: stateRef.current.bible,
            chronicles: priorChronicles,
            sharedUniverseSeeds: [],
            bookNumber: bn,
            bookTitle: book.title,
            chaptersBatch: missingInSlice.map((c) => ({
              number: c.number,
              title: c.title,
              pov: c.pov,
              timePlane: c.timePlane,
              synopsis: c.synopsis,
              microStory: c.microStory,
              foreshadowingSeed: c.foreshadowingSeed,
              parallelCharacterNote: c.parallelCharacterNote,
            })),
            previousBatchTail: previousChapterClosing,
            batchIndex: b + 1,
            totalBatches,
            editorNotes: getEffectiveEditorNotes(stateRef.current),
          },
          signal
        );
        madeAnyApiCall = true;

        const excerptMap = new Map<number, string>();
        let batchWords = 0;
        for (const item of batchResp.excerpts) {
          excerptMap.set(item.chapterNumber, item.proseExcerpt);
          batchWords += item.wordCount;
        }

        currentChapters = currentChapters.map((c) => {
          const text = excerptMap.get(c.number);
          if (!text) return c;
          return {
            ...c,
            miniBookExcerpts: {
              ...c.miniBookExcerpts,
              ES: text,
            },
          };
        });

        completedCount = currentChapters.filter((c) => Boolean(c.miniBookExcerpts?.ES?.trim())).length;

        const assembledEs = assembleMiniBookMarkdown(
          book.title,
          bn,
          currentChapters,
          'ES',
          currentOverviewEs
        );

        const batchSavedAt = new Date().toISOString();
        const afterBatchState: SagaState = {
          ...stateRef.current,
          books: {
            ...stateRef.current.books,
            [bn]: {
              ...stateRef.current.books[bn],
              chapters: currentChapters,
              miniBooks: {
                ...stateRef.current.books[bn].miniBooks,
                ES: assembledEs,
              },
              phase1AppliedFeedback: runAppliedSnapshot
                ? { ...runAppliedSnapshot, appliedAt: batchSavedAt }
                : stateRef.current.books[bn].phase1AppliedFeedback,
            },
          },
          lastSavedAt: batchSavedAt,
        };
        saveSagaState(afterBatchState, activeUniverseIdRef.current);
        stateRef.current = afterBatchState;
        setState(afterBatchState);
        void syncToDriveIfAuthorized(afterBatchState, `Mini-Libro Lote ${b + 1}/${totalBatches}`);

        updateLog(batchLogId, {
          status: 'success',
          model: batchResp.usage?.model,
          usage: batchResp.usage,
          scoreLabel: `${completedCount}/${totalChapters} caps · ${batchWords.toLocaleString('es-ES')} pal.`,
          message: `Lote ${b + 1}/${totalBatches} (Caps. ${firstNum}–${lastNum}) completado y guardado en localStorage${runAppliedSnapshot ? ` · [Con Feedback #${runAppliedSnapshot.revisionNumber}]` : ''}.`,
        });
      }

      if (signal.aborted) return;

      // -----------------------------------------------------------------------
      // STAGE 4: Final Double Audit 2A & 2B Certification on Complete Dossier
      // -----------------------------------------------------------------------
      if (madeAnyApiCall) {
        setPhase1Progress({
          stage: 'audit-final',
          iteration: 1,
          maxIterations: 3,
          batchCurrent: totalBatches,
          batchTotal: totalBatches,
          chaptersCompleted: completedCount,
          chaptersTotal: totalChapters,
          statusMessage: `Pausa de seguridad (${RPM_COOLDOWN_SECONDS}s) antes de la Certificación Final 10/10...`,
        });
        await waitRpmCooldown('Certificación Final 2A/2B del Dossier Fase 1', signal, true);
      }

      setPhase1Progress({
        stage: 'audit-final',
        iteration: 1,
        maxIterations: 1,
        batchCurrent: totalBatches,
        batchTotal: totalBatches,
        chaptersCompleted: completedCount,
        chaptersTotal: totalChapters,
        statusMessage: `Certificación Final · Auditoría Unificada 2A/2B (Flash-Lite · low) revisando los ${totalChapters} capítulos...`,
      });
      setActiveOpLabel(`Certificación Final · Auditoría Unificada 2A/2B (Flash-Lite · low) revisando Dossier Fase 1...`);

      const finalLogId = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_2A',
        agentName: 'Agentes 2A y 2B · Certificación Final Dossier',
        thinkingLevel: 'low',
        model: 'gemini-3.1-flash-lite',
        status: 'running',
        message: `Verificando el Dossier Fase 1 completo (${totalChapters} capítulos + Mini-Libro ordenado) en 1 llamada ligera...`,
      });

      const totalMiniWordsEs = currentChapters.reduce(
        (sum, c) => sum + countWords(c.miniBookExcerpts?.ES || ''),
        0
      );

      // Lean full-coverage dossier digest (keeps TPM compact while covering all 44 chapters)
      const finalDigest = [
        `RESUMEN DEL DOSSIER FASE 1: ${totalChapters} capítulos (${currentChapters.filter((c) => c.pov === 'Claire').length} Claire / ${currentChapters.filter((c) => c.pov === 'Ethan').length} Ethan) · Mini-Libro total: ${totalMiniWordsEs} palabras (~${Math.round(totalMiniWordsEs / Math.max(1, totalChapters))} pal./cap).`,
        '',
        'PRÓLOGO EDITORIAL:',
        currentOverviewEs.slice(0, 900),
        '',
        'VERIFICACIÓN COMPACTA DE LOS 44 EXTRACTOS DEL MINI-LIBRO:',
        ...currentChapters.map((c) => {
          const ex = c.miniBookExcerpts?.ES || '';
          const wc = countWords(ex);
          const opening = ex.slice(0, 95).replace(/\s+/g, ' ');
          const closing = ex.slice(-80).replace(/\s+/g, ' ');
          return `Cap ${c.number} [${c.pov}] "${c.title}" (${wc} pal.): ${opening} [...] ${closing}`;
        }),
      ].join('\n');

      const finalAuditResp = await editorialApi.audit2A2B(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
          bookNumber: bn,
          bookTitle: book.title,
          targetType: 'minibook-dossier',
          priorChaptersSummary: '',
          subjectContent: finalDigest,
          iteration: 1,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
        },
        signal
      );

      const finalCombinedAudit: DoubleAuditResult = {
        agent2A: finalAuditResp.agent2A,
        agent2B: finalAuditResp.agent2B,
        bothCertified: finalAuditResp.bothCertified,
        iterations: (book.phase1Audit?.iterations || 1),
      };

      const finalStampedAt = new Date().toISOString();
      const finalStampedSnapshot = runAppliedSnapshot
        ? { ...runAppliedSnapshot, appliedAt: finalStampedAt }
        : stateRef.current.books[bn].phase1AppliedFeedback;
      const finalHistory = runAppliedFeedbackText
        ? appendFeedbackRecord(stateRef.current.feedbackHistory, {
            scope: 'global',
            bookNumber: bn,
            text: runAppliedFeedbackText,
            appliedAt: finalStampedAt,
            revisionNumber: finalStampedSnapshot?.revisionNumber,
          })
        : stateRef.current.feedbackHistory;

      // Once applied and archived in feedbackHistory + phase1AppliedFeedback, clear the input box
      // (unless the user typed a different new draft while generation was running) to avoid confusion.
      const shouldClearEditorBox = Boolean(
        runAppliedFeedbackText &&
          (stateRef.current.editorNotes || '').trim() === runAppliedFeedbackText
      );

      const finalPhase1State: SagaState = {
        ...stateRef.current,
        editorNotes: shouldClearEditorBox ? '' : stateRef.current.editorNotes,
        feedbackHistory: finalHistory,
        books: {
          ...stateRef.current.books,
          [bn]: {
            ...stateRef.current.books[bn],
            phase1Audit: finalCombinedAudit,
            phase1AppliedFeedback: finalStampedSnapshot,
          },
        },
        lastSavedAt: finalStampedAt,
      };
      saveSagaState(finalPhase1State, activeUniverseIdRef.current);
      stateRef.current = finalPhase1State;
      setState(finalPhase1State);
      void syncToDriveIfAuthorized(finalPhase1State, `Certificación Final Fase 1 (Libro ${bn})`);

      updateLog(finalLogId, {
        status: finalAuditResp.bothCertified ? 'success' : 'warning',
        model: finalAuditResp.usage?.model,
        usage: finalAuditResp.usage,
        scoreLabel: `2A: ${finalAuditResp.agent2A.score}/10 · 2B: ${finalAuditResp.agent2B.score}/10`,
        message: finalAuditResp.bothCertified
          ? `Certificación 10/10 alcanzada en 2A y 2B${finalStampedSnapshot ? ` · [Feedback #${finalStampedSnapshot.revisionNumber} aplicado]` : ''}. Escaleta de ${totalChapters} caps, Mini-Libro completo y exportación PDF desbloqueados.`
          : `Certificación final completada (${finalAuditResp.agent2A.score}/10 en 2A · ${finalAuditResp.agent2B.score}/10 en 2B)${finalStampedSnapshot ? ` · [Feedback #${finalStampedSnapshot.revisionNumber} aplicado]` : ''}.`,
        detail: `${finalStampedSnapshot ? `Feedback #${finalStampedSnapshot.revisionNumber} aplicado:\n${finalStampedSnapshot.text}\n\n` : ''}2A (${finalAuditResp.agent2A.score}/10): ${finalAuditResp.agent2A.diagnosis}\n${finalAuditResp.agent2A.corrections.join('\n')}\n\n2B (${finalAuditResp.agent2B.score}/10): ${finalAuditResp.agent2B.diagnosis}\n${finalAuditResp.agent2B.corrections.join('\n')}`,
      });
    } catch (err) {
      handleError(err, 'AGENT_1', 'Fase 1 · Orquestador Escaleta y Mini-Libro', 'high');
    } finally {
      endOperation();
    }
  };

  // Transcreate 44-chapter Mini-Libro in sequential batches (Agent 3B, thinkingLevel: LOW)
  const transcreateMiniBookSingle = async (lang: TargetLanguageCode, signal?: AbortSignal) => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const sorted = [...book.chapters].sort((a, b) => a.number - b.number);
    const withEs = sorted.filter((c) => Boolean(c.miniBookExcerpts?.ES?.trim()));
    if (withEs.length === 0) return;

    const priorChronicles = getPriorChronicles(stateRef.current, bn);
    const totalBatches = Math.ceil(withEs.length / MINIBOOK_BATCH_SIZE);
    let updatedChapters = [...book.chapters];
    const alreadyComplete = withEs.every((c) => Boolean(c.miniBookExcerpts?.[lang]?.trim()));
    let doneCount = alreadyComplete
      ? 0
      : withEs.filter((c) => Boolean(c.miniBookExcerpts?.[lang]?.trim())).length;
    let madeCall = false;
    let totalPromptTokens = 0;
    let totalOutputTokens = 0;
    let totalThoughtsTokens = 0;
    let totalCachedTokens = 0;
    let totalAllTokens = 0;
    let lastUsageModel = 'gemini-3.1-flash-lite';

    const logId = appendLog({
      bookNumber: bn,
      agentId: 'AGENT_3B',
      agentName: `Agente 3B · Mini-Libro (${lang})`,
      thinkingLevel: 'minimal',
      model: 'gemini-3.1-flash-lite',
      status: 'running',
      message: alreadyComplete
        ? `Retranscreando los ${withEs.length} capítulos del Mini-Libro a ${lang} en ${totalBatches} lotes secuenciales (Flash-Lite · minimal)...`
        : doneCount > 0
          ? `Reanudando transcreación del Mini-Libro a ${lang} (${doneCount}/${withEs.length} guardados y aprovechados)...`
          : `Transcreando los ${withEs.length} capítulos del Mini-Libro a ${lang} en ${totalBatches} lotes secuenciales (Flash-Lite · minimal)...`,
    });

    for (let b = 0; b < totalBatches; b++) {
      if (signal?.aborted) break;
      const slice = withEs.slice(b * MINIBOOK_BATCH_SIZE, (b + 1) * MINIBOOK_BATCH_SIZE);
      const targetSlice = alreadyComplete
        ? slice
        : slice.filter((c) => !c.miniBookExcerpts?.[lang]?.trim());
      if (targetSlice.length === 0) {
        continue;
      }

      const firstNum = targetSlice[0].number;
      const lastNum = targetSlice[targetSlice.length - 1].number;

      if (madeCall) {
        setPhase1Progress({
          stage: 'transcreate-minibook',
          iteration: 1,
          maxIterations: 1,
          batchCurrent: b + 1,
          batchTotal: totalBatches,
          chaptersCompleted: doneCount,
          chaptersTotal: withEs.length,
          statusMessage: `Pausa de seguridad (${RPM_COOLDOWN_SECONDS}s) antes de transcrear ${lang} Lote ${b + 1}/${totalBatches}...`,
        });
        await waitRpmCooldown(`Mini-Libro ${lang} · Lote ${b + 1}/${totalBatches}`, signal, true);
      }

      setPhase1Progress({
        stage: 'transcreate-minibook',
        iteration: 1,
        maxIterations: 1,
        batchCurrent: b + 1,
        batchTotal: totalBatches,
        chaptersCompleted: doneCount,
        chaptersTotal: withEs.length,
        statusMessage: `Transcreando Mini-Libro a ${lang} · Lote ${b + 1}/${totalBatches} (Caps. ${firstNum}–${lastNum})...`,
      });
      setActiveOpLabel(
        `Agente 3B (Flash-Lite · minimal) transcreando Mini-Libro a ${lang} · Lote ${b + 1}/${totalBatches}...`
      );

      const resp = await editorialApi.transcreateMiniBookBatch(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
          bookNumber: bn,
          bookTitle: book.title,
          targetLang: lang,
          chaptersBatch: targetSlice.map((c) => ({
            number: c.number,
            title: c.title,
            pov: c.pov,
            sourceEsExcerpt: c.miniBookExcerpts!.ES!,
          })),
          batchIndex: b + 1,
          totalBatches,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
        },
        signal
      );
      madeCall = true;
      if (resp.usage) {
        lastUsageModel = resp.usage.model;
        totalPromptTokens += resp.usage.promptTokens;
        totalOutputTokens += resp.usage.outputTokens;
        totalThoughtsTokens += resp.usage.thoughtsTokens;
        totalCachedTokens += resp.usage.cachedTokens;
        totalAllTokens += resp.usage.totalTokens;
      }

      const map = new Map<number, string>();
      for (const item of resp.excerpts) {
        map.set(item.chapterNumber, item.proseExcerpt);
      }

      updatedChapters = updatedChapters.map((c) => {
        const translated = map.get(c.number);
        if (!translated) return c;
        return {
          ...c,
          miniBookExcerpts: {
            ...c.miniBookExcerpts,
            [lang]: translated,
          },
        };
      });

      doneCount = updatedChapters.filter((c) => Boolean(c.miniBookExcerpts?.[lang]?.trim())).length;
      const assembledLang = assembleMiniBookMarkdown(book.title, bn, updatedChapters, lang);

      setState((prev) => ({
        ...prev,
        books: {
          ...prev.books,
          [bn]: {
            ...prev.books[bn],
            chapters: updatedChapters,
            miniBooks: {
              ...prev.books[bn].miniBooks,
              [lang]: assembledLang,
            },
          },
        },
      }));
    }

    const totalLangWords = updatedChapters.reduce(
      (sum, c) => sum + countWords(c.miniBookExcerpts?.[lang] || ''),
      0
    );

    updateLog(logId, {
      status: 'success',
      model: lastUsageModel,
      usage: totalAllTokens > 0
        ? {
            model: lastUsageModel,
            thinkingLevel: 'minimal',
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
            thoughtsTokens: totalThoughtsTokens,
            cachedTokens: totalCachedTokens,
            totalTokens: totalAllTokens,
          }
        : undefined,
      scoreLabel: `${lang} · ${totalLangWords.toLocaleString('es-ES')} pal.`,
      message: `Mini-Libro completo (${doneCount} capítulos) transcreado nativamente a ${lang}.`,
    });
  };

  const handleTranscreateMiniBook = async (lang: TargetLanguageCode) => {
    const signal = beginOperation(`Transcreando Mini-Libro a ${lang} en lotes (Agente 3B · low)`);
    try {
      await transcreateMiniBookSingle(lang, signal);
    } catch (err) {
      handleError(err, 'AGENT_3B', `Agente 3B · Transcreador (${lang})`, 'low');
    } finally {
      endOperation();
    }
  };

  const handleTranscreateAllMiniBooks = async () => {
    const signal = beginOperation('Transcreando Mini-Libro a 5 idiomas (EN, FR, PT, IT, DE)');
    try {
      for (let i = 0; i < TARGET_LANGUAGES.length; i++) {
        const lang = TARGET_LANGUAGES[i];
        if (signal.aborted) break;
        if (i > 0) {
          await waitRpmCooldown(`Mini-Libro idioma ${lang}`, signal, true);
        }
        await transcreateMiniBookSingle(lang, signal);
      }
    } catch (err) {
      handleError(err, 'AGENT_3B', 'Agente 3B · Transcreación Multilingüe', 'low');
    } finally {
      endOperation();
    }
  };

  const handleApprovePhase1 = () => {
    const bn = stateRef.current.activeBook;
    const current = stateRef.current.books[bn];
    const audit = current.phase1Audit;
    const allMiniReady =
      current.chapters.length > 0 &&
      current.chapters.every((c) => Boolean(c.miniBookExcerpts?.ES?.trim()));

    if (!allMiniReady) {
      setBannerError(
        'Para aprobar la Fase 1 y abrir Fase 2 deben estar completos todos los capítulos del Mini-Libro.'
      );
      return;
    }

    const approvedState: SagaState = {
      ...stateRef.current,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...stateRef.current.books[bn],
          phase1Approved: true,
          phase1ApprovedAt: new Date().toISOString(),
        },
      },
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(approvedState, activeUniverseIdRef.current);
    stateRef.current = approvedState;
    setState(approvedState);
    setPhase2ChapterNum(getBookValidationStats(approvedState.books[bn]).nextUnlockedChapter);

    const scoreSummary = audit
      ? `2A: ${audit.agent2A.score}/10 · 2B: ${audit.agent2B.score}/10`
      : 'Escaleta 10/10 · 44/44 Mini-Libro';
    appendLog({
      bookNumber: bn,
      agentId: 'AGENT_1',
      agentName: 'Puerta Humana Editorial',
      thinkingLevel: 'low',
      status: 'success',
      scoreLabel: 'Fase 2 abierta',
      message: `Dossier Fase 1 del Libro ${bn} (${scoreSummary}) aprobado por el editor. Producción estricta capítulo a capítulo (~2.400–2.600 pal.) desbloqueada.`,
    });
    void syncToDriveIfAuthorized(approvedState, `Fase 1 aprobada (Libro ${bn})`);
    setActiveTab('phase2');
  };

  const handleRevokePhase1Approval = () => {
    const bn = stateRef.current.activeBook;
    setState((prev) => ({
      ...prev,
      books: {
        ...prev.books,
        [bn]: {
          ...prev.books[bn],
          phase1Approved: false,
        },
      },
    }));
  };

  // ---------------------------------------------------------------------------
  // PHASE 2: Certify Chapter Outline (1 -> 2A/2B loop max 3 iter -> 10/10)
  // ---------------------------------------------------------------------------
  const certifyChapterOutlineCore = async (
    chapterNumber: number,
    signal: AbortSignal,
    chapterFeedbackOverride?: string
  ): Promise<boolean> => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const chapter = book.chapters.find((c) => c.number === chapterNumber);
    if (!chapter) return false;

    const priorChronicles = getPriorChronicles(stateRef.current, bn);
    const priorChaptersSummary = buildPriorChaptersSummary(book, chapterNumber);
    const effectiveChapterFeedback =
      chapterFeedbackOverride !== undefined ? chapterFeedbackOverride : chapter.chapterFeedback || '';

    let currentOutline = chapter.detailedOutline || '';
    let currentTitle = chapter.title;
    let lastFeedback: { agent2A?: AuditReport; agent2B?: AuditReport } | undefined;

    const MAX_OUTLINE_ITER = 2;
    for (let iteration = 1; iteration <= MAX_OUTLINE_ITER; iteration++) {
      if (signal.aborted) return false;

      if (iteration > 1) {
        await waitRpmCooldown(`Cap. ${chapterNumber} · Iteración ${iteration}/${MAX_OUTLINE_ITER}`, signal);
      }

      setActiveOpLabel(
        `Cap. ${chapterNumber} · Iter. ${iteration}/${MAX_OUTLINE_ITER} · Agente 1 (low) construyendo esbozo...`
      );
      const log1Id = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_1',
        agentName: `Agente 1 · Esbozo Cap. ${chapterNumber}`,
        thinkingLevel: 'low',
        iteration,
        status: 'running',
        message:
          iteration === 1
            ? `Elaborando esbozo escénico detallado (${chapter.pov}) para ~2.400–2.600 palabras...`
            : `Reescribiendo esbozo del Cap. ${chapterNumber} con correcciones de 2A/2B...`,
      });

      const outResp = await editorialApi.architectChapter(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: [],
          bookNumber: bn,
          bookTitle: book.title,
          priorChaptersSummary,
          escaletaEntry: {
            number: chapter.number,
            title: chapter.title,
            pov: chapter.pov,
            targetWords: chapter.targetWords,
            timePlane: chapter.timePlane,
            synopsis: chapter.synopsis,
            microStory: chapter.microStory,
            foreshadowingSeed: chapter.foreshadowingSeed,
            parallelCharacterNote: chapter.parallelCharacterNote,
          },
          previousOutline: currentOutline || undefined,
          auditFeedback: lastFeedback,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
          chapterFeedback: effectiveChapterFeedback,
        },
        signal
      );

      currentOutline = outResp.outline;
      currentTitle = outResp.title || chapter.title;

      const afterOutlineState: SagaState = {
        ...stateRef.current,
        sharedUniverseSeeds: outResp.parallelSeed
          ? mergeParallelSeeds(stateRef.current.sharedUniverseSeeds, [outResp.parallelSeed])
          : stateRef.current.sharedUniverseSeeds,
        books: {
          ...stateRef.current.books,
          [bn]: {
            ...stateRef.current.books[bn],
            chapters: stateRef.current.books[bn].chapters.map((c) =>
              c.number === chapterNumber
                ? {
                    ...c,
                    title: currentTitle,
                    detailedOutline: currentOutline,
                    microStory: outResp.microStory,
                    foreshadowingSeed: outResp.foreshadowingSeed,
                    parallelCharacterNote: outResp.parallelCharacterNote ?? c.parallelCharacterNote,
                  }
                : c
            ),
          },
        },
        lastSavedAt: new Date().toISOString(),
      };
      saveSagaState(afterOutlineState, activeUniverseIdRef.current);
      stateRef.current = afterOutlineState;
      setState(afterOutlineState);

      updateLog(log1Id, {
        status: 'success',
        model: outResp.usage?.model,
        usage: outResp.usage,
        message: outResp.parallelSeed
          ? `Esbozo del Cap. ${chapterNumber} listo + semilla paralela registrada («${outResp.parallelSeed.name}»).`
          : `Esbozo del Cap. ${chapterNumber} («${currentTitle}») listo para auditoría ligera.`,
      });

      if (signal.aborted) return false;

      // Mandatory 25s safety pause before launching unified 2A/2B audit
      await waitRpmCooldown(`Cap. ${chapterNumber} · Auditoría Unificada 2A/2B`, signal);

      setActiveOpLabel(
        `Cap. ${chapterNumber} · Iter. ${iteration}/${MAX_OUTLINE_ITER} · Auditoría Unificada 2A/2B (Flash-Lite · low)...`
      );
      const log2Id = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_2A',
        agentName: `Agentes 2A y 2B · Cap. ${chapterNumber}`,
        thinkingLevel: 'low',
        model: 'gemini-3.1-flash-lite',
        iteration,
        status: 'running',
        message: `Auditando continuidad, POV único (${chapter.pov}), ética slow burn y calidez humana (1 llamada ligera)...`,
      });

      const auditResp = await editorialApi.audit2A2B(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: [],
          bookNumber: bn,
          bookTitle: book.title,
          targetType: 'chapter-outline',
          priorChaptersSummary,
          subjectContent: currentOutline,
          chapterMeta: { number: chapterNumber, title: currentTitle, pov: chapter.pov },
          iteration,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
          chapterFeedback: effectiveChapterFeedback,
        },
        signal
      );

      const doubleAudit: DoubleAuditResult = {
        agent2A: auditResp.agent2A,
        agent2B: auditResp.agent2B,
        bothCertified: auditResp.bothCertified,
        iterations: iteration,
      };

      const afterAuditState: SagaState = {
        ...stateRef.current,
        books: {
          ...stateRef.current.books,
          [bn]: {
            ...stateRef.current.books[bn],
            chapters: stateRef.current.books[bn].chapters.map((c) =>
              c.number === chapterNumber ? { ...c, outlineAudit: doubleAudit } : c
            ),
          },
        },
        lastSavedAt: new Date().toISOString(),
      };
      saveSagaState(afterAuditState, activeUniverseIdRef.current);
      stateRef.current = afterAuditState;
      setState(afterAuditState);

      const outlineAcceptable =
        auditResp.bothCertified ||
        (auditResp.agent2A.score >= 8 && auditResp.agent2B.score >= 6);

      updateLog(log2Id, {
        status: outlineAcceptable ? 'success' : 'warning',
        model: auditResp.usage?.model,
        usage: auditResp.usage,
        scoreLabel: `2A: ${auditResp.agent2A.score}/10 · 2B: ${auditResp.agent2B.score}/10`,
        message: auditResp.bothCertified
          ? `Cap. ${chapterNumber} CERTIFICADO 10/10 en 2A y 2B.`
          : outlineAcceptable
            ? `Esbozo del Cap. ${chapterNumber} validado (${auditResp.agent2A.score}/10 · ${auditResp.agent2B.score}/10) y listo para redactar.`
            : iteration < MAX_OUTLINE_ITER
              ? `Cap. ${chapterNumber} en revisión. Reenviando correcciones al Agente 1...`
              : `Auditoría opcional completada en ${MAX_OUTLINE_ITER} iteraciones.`,
        detail: `2A (${auditResp.agent2A.score}/10): ${auditResp.agent2A.diagnosis}\n${auditResp.agent2A.corrections.join('\n')}\n\n2B (${auditResp.agent2B.score}/10): ${auditResp.agent2B.diagnosis}\n${auditResp.agent2B.corrections.join('\n')}`,
      });

      if (outlineAcceptable) {
        return true;
      }

      lastFeedback = {
        agent2A: auditResp.agent2A,
        agent2B: auditResp.agent2B,
      };
    }

    return true;
  };

  const handleCertifyChapterOutline = async (chapterNumber: number) => {
    const signal = beginOperation(`Certificando esbozo del Capítulo ${chapterNumber} (bucle 10/10)`);
    try {
      await certifyChapterOutlineCore(chapterNumber, signal);
    } catch (err) {
      handleError(err, 'AGENT_2A', `Auditoría Cap. ${chapterNumber}`, 'high');
    } finally {
      endOperation();
    }
  };

  // ---------------------------------------------------------------------------
  // PHASE 2: Agent 3A Draft Master Chapter ES (~2,400–2,600 words, strictly 10/10)
  // ---------------------------------------------------------------------------
  const draftChapterEsCore = async (
    chapterNumber: number,
    signal: AbortSignal,
    criticNotes?: string,
    chapterFeedbackOverride?: string,
    options?: { isEditorRevision?: boolean; editorNotesOverride?: string; reviewOnly?: boolean }
  ) => {
    const source = stateRef.current;
    const bn = source.activeBook;
    const book = source.books[bn];
    const chapter = book.chapters.find(c => c.number === chapterNumber);
    if (!chapter) throw new Error(`No se encontró el Capítulo ${chapterNumber}.`);
    const currentNotes = options?.editorNotesOverride ?? source.editorNotes ?? '';
    const currentFeedback = chapterFeedbackOverride ?? chapter.chapterFeedback ?? '';
    const editorNotes = getEffectiveEditorNotes(source, currentNotes);
    // Chapter corrections stay active after their input box is cleared. Deduplicate verbatim only.
    const chapterFeedback = [...new Set([
      ...(source.feedbackHistory || []).filter(f => f.scope === 'chapter' && f.bookNumber === bn &&
        f.chapterNumber === chapterNumber && f.activeInSaga !== false).map(f => f.text.trim()),
      currentFeedback.trim(),
    ].filter(text => Boolean(text) && !isAlreadyAppliedLiteralFeedback(text, chapter.versions.ES?.text || '')))].join('\n\n');
    let continuityContext = buildChapterContext(book, chapterNumber);
    if (chapterNumber > 1) {
      const memoryPlan = await planGlobalContinuity(globalContinuityInput({ ...source, editorNotes: currentNotes }), chapterNumber - 1);
      const approved = memoryPlan.validCheckpoints.filter(cp => cp.report.passed).at(-1);
      if (approved) continuityContext = buildChapterContext(book, chapterNumber, { through: approved.through, ledger: approved.report.ledger });
    }
    const chronicles = getPriorChronicles(source, bn);
    const chapterMeta = {
      number: chapter.number, title: chapter.title, pov: chapter.pov, targetWords: chapter.targetWords,
      timePlane: chapter.timePlane,
      outline: `PLAN ESPECÍFICO PRIORITARIO:\n${chapter.synopsis}\n\nDESARROLLO PREVIO (subordinado al plan específico, canon y directrices actuales; no copiar contradicciones):\n${chapter.detailedOutline || chapter.miniBookExcerpts?.ES || ''}`,
      synopsis: chapter.synopsis,
    };
    // Interpret only the CURRENT chapter request, never replay historical replacement commands.
    const literalEdits = !options?.reviewOnly && !criticNotes?.trim() && chapter.versions.ES?.text
      ? parseLiteralFeedback(currentFeedback) : null;
    const mode = options?.reviewOnly ? 'review' : literalEdits ? 'literal' : 'generation';
    const keyData = JSON.stringify({ editorialControlVersion: EDITORIAL_CONTROL_VERSION, bible: source.bible, chronicles, chapterMeta,
      continuityContext, editorNotes, chapterFeedback, criticNotes: criticNotes || '', reviewOnly: Boolean(options?.reviewOnly),
      ...(literalEdits ? { mode, literalEdits } : {}) });
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(keyData));
    const contextKey = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    const previous = chapter.productionRun;
    const resume = previous && (['interrupted', 'running'].includes(previous.status) ||
      (previous.status === 'pending' && !previous.error)) &&
      previous.contextKey === contextKey && previous.text === (chapter.versions.ES?.text || '');
    const now = new Date().toISOString();
    const initial: ChapterProductionRun = resume ? previous : {
      id: makeLogId(), contextKey, startedAt: now, status: 'running', round: 1,
      text: chapter.versions.ES?.text || '', calls: options?.reviewOnly ? [{ step: 'write', round: 1 }] : [],
      previousVersion: chapter.versions.ES ? structuredClone(chapter.versions.ES) : undefined,
      mode,
    };
    if (!resume && literalEdits) {
      const patch = applyLiteralReplacements(initial.text, literalEdits);
      if (!patch.applied) throw new Error('Las sustituciones no cambian el texto. No se han consumido llamadas; usa «Revisar 2A + 2B» si quieres auditar el borrador actual.');
      initial.text = patch.text;
      initial.literalEdits = literalEdits;
      initial.literalCheck = { applied: patch.applied, alreadyApplied: patch.alreadyApplied, verified: true };
      initial.calls = [{ step: 'local-edit', round: 1 }];
    }
    const plan = remainingChapterPlan(initial, options?.reviewOnly ? 1 : maxChapterRounds);
    const quotaCheckResponse = await apiFetch('/api/quota/check', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan }), signal });
    const quotaCheck = await quotaCheckResponse.json();
    if (!quotaCheckResponse.ok) throw new Error(quotaCheck.error || 'No se puede comprobar la cuota antes de generar.');
    if (!quotaCheck.allowed) throw new Error(`No hay cuota diaria local para completar esta operación. ${quotaCheck.shortages.join(' ')} El borrador sigue intacto.`);
    if (!resume && initial.mode === 'literal') {
      appendLog({ bookNumber: bn, agentId: 'AGENT_3A', agentName: `Corrección literal local · Cap. ${chapterNumber}`,
        model: 'local', thinkingLevel: 'minimal', status: 'success',
        message: `${initial.literalCheck!.applied} sustitución(es) exacta(s). Resto del capítulo intacto. 0 tokens de escritura; pendiente de los revisores 2A y 2B.`,
        detail: JSON.stringify(initial.literalEdits, null, 2) });
    }
    const save = async (run: ChapterProductionRun) => {
      const current = stateRef.current;
      const reports = [run.reviewerA, run.reviewerB];
      const complete = reports.every(Boolean);
      const qaReport: CriticQAReport | undefined = complete ? {
        score: Math.min(run.reviewerA!.score, run.reviewerB!.score),
        diagnosis: `2A: ${run.reviewerA!.diagnosis}\n2B: ${run.reviewerB!.diagnosis}`,
        strengths: [],
        issues: reports.flatMap(r => r?.corrections || []),
        revisionNotes: reports.flatMap(r => r?.corrections || []).join('\n'),
        auditedAt: new Date().toISOString(),
      } : undefined;
      const written = run.calls.some(c => c.step === 'write' || c.step === 'local-edit') && Boolean(run.text.trim());
      const next: SagaState = {
        ...current,
        books: { ...current.books, [bn]: {
          ...current.books[bn], chapters: current.books[bn].chapters.map(c => c.number !== chapterNumber ? c : {
            ...c, productionRun: run,
            ...(written ? {
              humanValidated: false, humanValidatedAt: undefined,
              versions: { ...c.versions, ES: { text: run.text, wordCount: countWords(run.text),
                updatedAt: new Date().toISOString(), qaReport,
                continuitySummary: isCertified(run.reviewerA) ? run.continuitySummary : undefined } },
            } : {}),
          }),
        } }, lastSavedAt: new Date().toISOString(),
      };
      stateRef.current = next;
      saveSagaState(next, activeUniverseIdRef.current);
      setState(next);
      // Sequential durable checkpoints; a quota error never discards a completed writer/reviewer.
      await uploadCloudBackupFile('local-sync-token', next, undefined, activeUniverseIdRef.current);
    };
    const result = await runChapterPipeline(initial, {
      signal, save, maxRounds: options?.reviewOnly ? 1 : Math.max(initial.round, maxChapterRounds) as 1 | 2,
      beforeCall: async step => {
        const response = await apiFetch('/api/quota', { signal });
        if (!response.ok) throw new Error('No se puede comprobar la cuota antes de la siguiente llamada.');
        const quota = await response.json() as FreeQuotaSnapshot;
        const model = quota.models.find(m => m.model === (step === 'write' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite'))!;
        const usingFallbackForModel = Boolean(
          quota.fallbackConfigured &&
            (!model.remainingToday || quota.fallbackModels?.includes(model.model))
        );
        if (!model.remainingToday && !quota.fallbackConfigured) {
          throw new Error(`Cuota diaria local agotada para ${model.label}. Se conserva el progreso.`);
        }
        if (!usingFallbackForModel) {
          const wait = Math.max(0, Math.ceil((Date.parse(model.nextRequestAt) - Date.now()) / 1000));
          await waitSecondsAbortable(wait, signal, remaining => {
            setActiveOpLabel(`Cap. ${chapterNumber} · Pausa ${model.label}: ${remaining}s según cuota por minuto...`);
          });
        }
      },
      write: async (text, corrections, round) => {
        signal.throwIfAborted();
        setActiveOpLabel(`Cap. ${chapterNumber} · ${round === 1 ? 'Escritura' : 'Corrección conjunta 2A/2B'}...`);
        const logId = appendLog({ bookNumber: bn, agentId: 'AGENT_3A',
          agentName: `Escritor ES · Cap. ${chapterNumber}`, thinkingLevel: 'low', status: 'running',
          iteration: round, message: round === 1 ? 'Escritura con contexto acotado y feedback guardado.' : 'Una corrección conjunta sobre el borrador existente.' });
        try {
          const response = await editorialApi.writeChapterEs({ bible: source.bible, chronicles,
            sharedUniverseSeeds: [], bookNumber: bn, bookTitle: book.title, priorChaptersSummary: '',
            continuityContext, chapter: chapterMeta, previousChapterText: text || undefined,
            isEditorRevision: Boolean(text), editorNotes, chapterFeedback,
            criticNotes: [criticNotes, corrections].filter(Boolean).join('\n'),
          }, signal);
          updateLog(logId, { status: response.text.trim() ? 'success' : 'warning',
            model: response.usage?.model, usage: response.usage,
            message: `${response.writerFallback ? `${response.writerFallback} ` : ''}Borrador recibido: ${response.wordCount} palabras. Pendiente de doble revisión.` });
          return response;
        } catch (error) {
          updateLog(logId, { status: 'error', message: error instanceof Error ? error.message : 'Escritura interrumpida.' });
          throw error;
        }
      },
      review: async (reviewer, text, round) => {
        signal.throwIfAborted();
        setActiveOpLabel(`Cap. ${chapterNumber} · Revisor ${reviewer} · vuelta ${round}...`);
        const logId = appendLog({ bookNumber: bn, agentId: reviewer === '2A' ? 'AGENT_2A' : 'AGENT_2B',
          agentName: `Revisor ${reviewer} · Cap. ${chapterNumber}`, thinkingLevel: 'low',
          model: 'gemini-3.1-flash-lite', status: 'running', iteration: round,
          message: reviewer === '2A' ? 'Revisando continuidad, fechas, POV y ética.' : 'Revisando voz, diálogos, ritmo y calidad literaria de forma independiente.' });
        try {
          const response = await editorialApi.reviewManuscript({ universeId: activeUniverseIdRef.current, bible: source.bible, chronicles,
            bookNumber: bn, bookTitle: book.title, chapterNumber, chapterTitle: chapter.title,
            pov: chapter.pov, reviewer, chapterText: text, continuityContext, editorNotes, chapterFeedback,
            literalVerification: initial.mode === 'literal' ? {
              originalText: initial.previousVersion!.text, replacements: initial.literalEdits!,
            } : undefined }, signal);
          updateLog(logId, { status: isCertified(response.report) ? 'success' : 'warning',
            model: response.usage?.model, usage: response.usage, scoreLabel: isUnusableReview(response.report) ? `${reviewer}: sin dictamen válido` : `${reviewer}: ${response.report.score}/10`,
            message: response.report.diagnosis, detail: response.report.corrections.join('\n') });
          return response;
        } catch (error) {
          updateLog(logId, { status: 'error', message: error instanceof Error ? error.message : 'Revisión interrumpida.' });
          throw error;
        }
      },
    });
    const finishedAt = new Date().toISOString();
    // Archive as applied only after a writer actually returned a manuscript.
    const wrote = !options?.reviewOnly && !result.error && result.calls.some(c => c.step === 'write' || c.step === 'local-edit');
    if (wrote) {
      const current = stateRef.current;
      let history = current.feedbackHistory;
      if (currentNotes.trim()) history = appendFeedbackRecord(history, { scope: 'global', bookNumber: bn,
        text: currentNotes, appliedAt: finishedAt });
      if (currentFeedback.trim()) history = appendFeedbackRecord(history, { scope: 'chapter', bookNumber: bn,
        chapterNumber, text: currentFeedback, appliedAt: finishedAt });
      const next = { ...current, feedbackHistory: history,
        books: { ...current.books, [bn]: { ...current.books[bn],
          chapters: current.books[bn].chapters.map(c => c.number === chapterNumber &&
            c.chapterFeedback?.trim() === currentFeedback.trim() ? { ...c, chapterFeedback: '' } : c) } } };
      stateRef.current = next; saveSagaState(next, activeUniverseIdRef.current); setState(next);
      await uploadCloudBackupFile('local-sync-token', next, undefined, activeUniverseIdRef.current);
    }
    const totalTokens = result.calls.reduce((sum, c) => sum + (c.usage?.totalTokens || 0), 0);
    const estimatedCost = result.calls.reduce((sum, c) => sum + calculateUsageCostEur(c.usage), 0);
    appendLog({ bookNumber: bn, agentId: 'AGENT_3A', agentName: `Resultado · Cap. ${chapterNumber}`,
      thinkingLevel: 'low', status: result.status === 'certified' ? 'success' : 'warning',
      message: result.status === 'certified'
        ? 'Dos revisores 10/10. Pendiente de vuestra lectura y validación.'
        : 'Guardado pendiente: no ha obtenido dos dictámenes 10/10. No se generarán más vueltas automáticamente.',
      detail: `${result.calls.filter(c => c.usage).length} llamadas medidas · ${totalTokens} tokens · equivalente a tarifa de pago: ${estimatedCost.toFixed(5)} € (no es facturación).`,
    });
  };

  const handleAuditDocuments = async (through: number) => {
    const signal = beginOperation(`Leyendo Word y PDF de los capítulos 1–${through}...`);
    setDocumentAudit(null);
    try {
      const report = await auditBookDocuments(stateRef.current.books[stateRef.current.activeBook], through, signal);
      setDocumentAudit(report);
      setImportNotice(`Word/PDF 1–${through}: ${report.passed ? 'texto y cabeceras coinciden' : 'faltan archivos o hay diferencias; consulta el detalle'}. 0 llamadas a Gemini.`);
      document.getElementById('revision-documentos')?.scrollIntoView({ behavior: 'smooth' });
    } catch (error) { handleError(error, 'AGENT_2A', 'Lectura de Word/PDF', 'low'); }
    finally { endOperation(); }
  };

  const handleReviewGlobalContinuity = async (through: number) => {
    const signal = beginOperation(`Revisando continuidad global de los capítulos 1–${through}...`);
    const bn = stateRef.current.activeBook;
    try {
      setDocumentAudit(null);
      const snapshot = stateRef.current;
      const book = snapshot.books[bn];
      const audit = await auditBookDocuments(book, through, signal);
      setDocumentAudit(audit);
      document.getElementById('revision-documentos')?.scrollIntoView({ behavior: 'smooth' });
      if (!audit.passed) throw new Error('No se ha llamado a Gemini: faltan Word/PDF o difieren del manuscrito actual. Consulta el informe de archivos.');
      const input = globalContinuityInput(snapshot);
      const plan = await planGlobalContinuity(input, through);
      if (!plan.cached) {
        const check = await apiFetch('/api/quota/check', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: { 'gemini-3.1-flash-lite': plan.batches.length } }), signal });
        const quota = await check.json();
        if (!check.ok || !quota.allowed) throw new Error(quota.error || quota.shortages?.join(' ') || 'No hay cuota para la revisión global.');
      }
      const result = await runGlobalContinuity(input, plan, {
        signal,
        review: async request => {
          setActiveOpLabel(`Continuidad global · Capítulos ${request.from}–${request.through} · Flash-Lite...`);
          const logId = appendLog({ bookNumber: bn, agentId: 'AGENT_2A', agentName: `Continuidad global · Caps. ${request.from}–${request.through}`,
            model: 'gemini-3.1-flash-lite', thinkingLevel: 'low', status: 'running',
            message: 'Comprobando cronología, nombres, relaciones, causalidad y rumbo de la escaleta. Los capítulos anteriores se representan por la memoria revisada.' });
          try {
            const response = await editorialApi.reviewGlobalContinuity({ ...request, documentSource: {
              chapters: book.chapters.filter(c => c.number <= request.through).map(c => ({
                number: c.number, title: c.title, pov: c.pov, text: c.versions.ES?.text || '',
              })),
            } }, signal);
            updateLog(logId, { usage: response.usage, model: response.usage?.model || 'gemini-3.1-flash-lite',
              status: response.valid && response.report?.passed ? 'success' : 'warning',
              message: response.report?.diagnosis || response.error || 'Informe incompleto.',
              scoreLabel: response.report ? `Global: ${response.report.score}/10` : 'Sin certificar',
              detail: response.report?.issues.map(i => `Cap. ${i.chapters.join(', ')}: ${i.message}\nPropuesta: ${i.correction}`).join('\n\n') });
            if (!response.valid || !response.report) throw new Error(response.error || 'El informe global no es válido.');
            return { report: response.report, usage: response.usage };
          } catch (error) {
            updateLog(logId, { status: 'error', message: error instanceof Error ? error.message : 'Revisión global interrumpida.' });
            throw error;
          }
        },
        save: async checkpoints => {
          const current = stateRef.current;
          const next: SagaState = { ...current, books: { ...current.books, [bn]: {
            ...current.books[bn], globalContinuityCheckpoints: checkpoints,
          } }, lastSavedAt: new Date().toISOString() };
          stateRef.current = next; saveSagaState(next, activeUniverseIdRef.current); setState(next);
          await uploadCloudBackupFile('local-sync-token', next, undefined, activeUniverseIdRef.current);
        },
      });
      setImportNotice(result.cached
        ? `Informe global 1–${result.checkpoint.through} recuperado sin cambios: 0 llamadas y 0 tokens nuevos. Nota ${result.checkpoint.report.score}/10.`
        : `Revisión global 1–${result.checkpoint.through} guardada: ${result.calls} llamada(s) de Flash-Lite. Nota ${result.checkpoint.report.score}/10. Los textos no se han modificado.`);
    } catch (error) { handleError(error, 'AGENT_2A', 'Continuidad global', 'low'); }
    finally { endOperation(); }
  };

  const handleDraftChapterEs = async (chapterNumber: number, criticNotes?: string) => {
    const signal = beginOperation(`Redactando Capítulo ${chapterNumber} en Español (Agente 3A · low)`);
    try {
      await draftChapterEsCore(chapterNumber, signal, criticNotes, undefined, {
        isEditorRevision: Boolean(criticNotes),
      });
    } catch (err) {
      handleError(err, 'AGENT_3A', `Agente 3A · Cap. ${chapterNumber}`, 'low');
    } finally {
      endOperation();
    }
  };

  // STRICT 1-BY-1 PHASE 2 PRODUCTION:
  // Certifies outline with 2A/2B (if needed) + drafts ONLY Chapter N (~2,400-2,600 words)
  // and MANDATORILY STOPS waiting for human editor review & validation.
  const handleProduceSingleChapter = async (
    chapterNumber: number,
    chapterFeedbackOverride?: string,
    editorNotesOverride?: string
  ) => {
    const bn = stateRef.current.activeBook;
    const valStats = getBookValidationStats(stateRef.current.books[bn]);
    if (chapterNumber > valStats.nextUnlockedChapter) {
      setBannerError(
        `Producción estricta capítulo a capítulo: valida primero el Capítulo ${valStats.nextUnlockedChapter} antes de redactar el Capítulo ${chapterNumber}.`
      );
      return;
    }

    // Flush any live unsaved feedback before running
    if (
      editorNotesOverride !== undefined &&
      editorNotesOverride !== (stateRef.current.editorNotes || '')
    ) {
      handleSaveEditorNotes(editorNotesOverride);
    }
    if (chapterFeedbackOverride !== undefined) {
      const existingFb =
        stateRef.current.books[bn].chapters.find((c) => c.number === chapterNumber)
          ?.chapterFeedback || '';
      if (chapterFeedbackOverride !== existingFb) {
        handleSaveChapterFeedback(chapterNumber, chapterFeedbackOverride);
      }
    }

    const signal = beginOperation(
      `Capítulo ${chapterNumber} · Escritura y doble revisión (máximo ${maxChapterRounds} vuelta(s))`
    );
    try {
      const currentChapter = stateRef.current.books[bn].chapters.find(
        (c) => c.number === chapterNumber
      );
      if (!currentChapter) return;

      // One chapter at a time; each completed writer/reviewer is checkpointed independently.
      await draftChapterEsCore(chapterNumber, signal, undefined, chapterFeedbackOverride, {
        editorNotesOverride,
      });
    } catch (err) {
      handleError(err, 'AGENT_3A', `Producción Cap. ${chapterNumber}`, 'low');
    } finally {
      endOperation();
    }
  };

  // Rewrite ONLY Chapter N applying global editorNotes + chapter-specific feedback directly over the
  // existing draft (no blocking 10/10 outline loop), then STOP for review
  const handleRegenerateChapterWithFeedback = async (
    chapterNumber: number,
    chapterFeedback: string,
    editorNotesOverride?: string
  ) => {
    const bn = stateRef.current.activeBook;
    const effectiveNotes =
      editorNotesOverride !== undefined ? editorNotesOverride : stateRef.current.editorNotes || '';

    // Synchronously persist BOTH global directives and chapter-specific feedback (plus permanent history) before API call
    const now = new Date().toISOString();
    let updatedHistory = stateRef.current.feedbackHistory;
    if (effectiveNotes.trim()) {
      updatedHistory = appendFeedbackRecord(updatedHistory, {
        scope: 'global',
        bookNumber: bn,
        text: effectiveNotes,
      });
    }
    if (chapterFeedback.trim()) {
      updatedHistory = appendFeedbackRecord(updatedHistory, {
        scope: 'chapter',
        bookNumber: bn,
        chapterNumber,
        text: chapterFeedback,
      });
    }
    const preSavedState: SagaState = {
      ...stateRef.current,
      editorNotes: effectiveNotes,
      feedbackHistory: updatedHistory,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...stateRef.current.books[bn],
          chapters: stateRef.current.books[bn].chapters.map((c) =>
            c.number === chapterNumber ? { ...c, chapterFeedback } : c
          ),
        },
      },
      lastSavedAt: now,
    };
    saveSagaState(preSavedState, activeUniverseIdRef.current);
    stateRef.current = preSavedState;
    setState(preSavedState);

    const signal = beginOperation(
      `Re-generando Capítulo ${chapterNumber} con tu Feedback (se detendrá para nueva revisión)`
    );
    try {
      const currentChapter = stateRef.current.books[bn].chapters.find(
        (c) => c.number === chapterNumber
      );
      if (!currentChapter) return;

      // Apply the editor's corrections directly on the existing chapter text + outline without
      // getting blocked by the 3-iteration 10/10 outline gate.
      await draftChapterEsCore(chapterNumber, signal, undefined, chapterFeedback, {
        isEditorRevision: true,
        editorNotesOverride: effectiveNotes,
      });
    } catch (err) {
      handleError(err, 'AGENT_3A', `Re-generación Cap. ${chapterNumber}`, 'medium');
    } finally {
      endOperation();
    }
  };

  // Validate Chapter N, save to localStorage + Drive, and advance to Chapter N+1.
  // Existing drafts always open with zero API calls; autoGenerateNext only fills an empty chapter.
  const handleValidateChapterAndNext = async (
    chapterNumber: number,
    autoGenerateNext = true
  ) => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const chapter = book.chapters.find((c) => c.number === chapterNumber);
    if (!chapter || !chapter.versions.ES?.text?.trim()) {
      setBannerError(
        `Debes redactar el Capítulo ${chapterNumber} en español antes de poder validarlo.`
      );
      return;
    }

    if (!chapter.humanValidated && (chapter.productionRun?.status !== 'certified' ||
        !hasCurrentEditorialChecks(chapter.productionRun.reviewerA) || !hasCurrentEditorialChecks(chapter.productionRun.reviewerB) ||
        !isCertified(chapter.productionRun.reviewerA) || !isCertified(chapter.productionRun.reviewerB) ||
        chapter.productionRun.text !== chapter.versions.ES.text)) {
      setBannerError('Antes de validar, el texto actual debe obtener 10/10 de los revisores 2A y 2B. Usa «Revisar 2A + 2B» para auditar el borrador guardado.');
      return;
    }

    const now = new Date().toISOString();
    const validatedState: SagaState = {
      ...stateRef.current,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...stateRef.current.books[bn],
          chapters: stateRef.current.books[bn].chapters.map((c) =>
            c.number === chapterNumber
              ? { ...c, humanValidated: true, humanValidatedAt: now }
              : c
          ),
        },
      },
      lastSavedAt: now,
    };

    saveSagaState(validatedState, activeUniverseIdRef.current);
    stateRef.current = validatedState;
    setState(validatedState);
    void syncToDriveIfAuthorized(validatedState, `Capítulo ${chapterNumber} validado`);

    const totalChapters = validatedState.books[bn].chapters.length;
    const updatedStats = getBookValidationStats(validatedState.books[bn]);
    const nextAction = getNextChapterAction(validatedState.books[bn], chapterNumber, autoGenerateNext);

    appendLog({
      bookNumber: bn,
      agentId: 'AGENT_1',
      agentName: `Validación Humana · Cap. ${chapterNumber}`,
      thinkingLevel: 'low',
      status: 'success',
      scoreLabel: `${updatedStats.validated}/${totalChapters} validados`,
      message: updatedStats.allValidated
        ? `Capítulo final ${chapterNumber}/${totalChapters} validado. ¡Fase 3 · Ensamblaje Final desbloqueada!`
        : nextAction === 'generate'
          ? `Capítulo ${chapterNumber}/${totalChapters} validado y guardado. Avanzando y redactando Capítulo ${chapterNumber + 1}...`
          : `Capítulo ${chapterNumber}/${totalChapters} validado y guardado. Abriendo el Capítulo ${chapterNumber + 1} sin generar ni reescribir (0 tokens).`,
    });

    if (updatedStats.allValidated || chapterNumber >= totalChapters) {
      setImportNotice(
        `¡Todos los ${totalChapters}/${totalChapters} capítulos del Libro ${bn} han sido validados! Fase 3 · Ensamblaje Final desbloqueada.`
      );
      setActiveTab('phase3');
      return;
    }

    const nextChapterNumber = chapterNumber + 1;
    setPhase2ChapterNum(nextChapterNumber);
    if (nextAction === 'generate') {
      await handleProduceSingleChapter(nextChapterNumber);
    }
  };

  // ---------------------------------------------------------------------------
  // PHASE 2: Agent 3B Transcreate Chapter (thinkingLevel: LOW)
  // ---------------------------------------------------------------------------
  const transcreateChapterCore = async (
    chapterNumber: number,
    lang: TargetLanguageCode,
    signal: AbortSignal,
    criticNotes?: string
  ) => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const chapter = book.chapters.find((c) => c.number === chapterNumber);
    const esText = chapter?.versions.ES?.text;
    if (!chapter || !esText) {
      throw new Error(`El Capítulo ${chapterNumber} aún no tiene texto maestro en español.`);
    }

    const priorChronicles = getPriorChronicles(stateRef.current, bn);
    setActiveOpLabel(`Cap. ${chapterNumber} · Agente 3B (Flash-Lite · minimal) transcreando a ${lang}...`);
    const logId = appendLog({
      bookNumber: bn,
      agentId: 'AGENT_3B',
      agentName: `Agente 3B · Cap. ${chapterNumber} (${lang})`,
      thinkingLevel: 'minimal',
      model: 'gemini-3.1-flash-lite',
      status: 'running',
      message: criticNotes
        ? `Regenerando transcreación ${lang} con notas del Agente 4...`
        : `Transcreación literaria nativa a ${lang} desde el maestro ES...`,
    });

    const resp = await editorialApi.transcreate(
      {
        bible: stateRef.current.bible,
        chronicles: priorChronicles,
        sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
        bookNumber: bn,
        bookTitle: book.title,
        targetLang: lang,
        contentType: 'chapter',
        sourceEsText: esText,
        chapterTitle: chapter.title,
        pov: chapter.pov,
        criticNotes,
        editorNotes: getEffectiveEditorNotes(stateRef.current),
      },
      signal
    );

    setState((prev) => ({
      ...prev,
      books: {
        ...prev.books,
        [bn]: {
          ...prev.books[bn],
          chapters: prev.books[bn].chapters.map((c) =>
            c.number === chapterNumber
              ? {
                  ...c,
                  versions: {
                    ...c.versions,
                    [lang]: {
                      text: resp.text,
                      translatedTitle: resp.translatedTitle,
                      wordCount: resp.wordCount,
                      updatedAt: new Date().toISOString(),
                    },
                  },
                }
              : c
          ),
        },
      },
    }));

    updateLog(logId, {
      status: 'success',
      model: resp.usage?.model,
      usage: resp.usage,
      scoreLabel: `${lang} · ${resp.wordCount} pal.`,
      message: `Cap. ${chapterNumber} transcreado a ${lang} (${resp.wordCount} palabras).`,
    });
  };

  const handleTranscreateChapter = async (
    chapterNumber: number,
    lang: TargetLanguageCode,
    criticNotes?: string
  ) => {
    const signal = beginOperation(`Transcreando Cap. ${chapterNumber} a ${lang} (Agente 3B · low)`);
    try {
      await transcreateChapterCore(chapterNumber, lang, signal, criticNotes);
    } catch (err) {
      handleError(err, 'AGENT_3B', `Agente 3B · Cap. ${chapterNumber} (${lang})`, 'low');
    } finally {
      endOperation();
    }
  };

  const handleTranscreateChapterAll5 = async (chapterNumber: number) => {
    const signal = beginOperation(
      `Transcreando Cap. ${chapterNumber} a 5 idiomas (EN, FR, PT, IT, DE)`
    );
    try {
      for (let i = 0; i < TARGET_LANGUAGES.length; i++) {
        const lang = TARGET_LANGUAGES[i];
        if (signal.aborted) break;
        if (i > 0) {
          await waitRpmCooldown(`Cap. ${chapterNumber} · Idioma ${lang}`, signal);
        }
        await transcreateChapterCore(chapterNumber, lang, signal);
      }
    } catch (err) {
      handleError(err, 'AGENT_3B', `Agente 3B · Cap. ${chapterNumber} (5 idiomas)`, 'low');
    } finally {
      endOperation();
    }
  };

  const handleTranscreateMissingForLanguage = async (lang: TargetLanguageCode) => {
    const bn = stateRef.current.activeBook;
    const pending = stateRef.current.books[bn].chapters.filter(
      (c) => Boolean(c.versions.ES) && !c.versions[lang]
    );
    if (pending.length === 0) return;

    const signal = beginOperation(
      `Transcreando ${pending.length} capítulo(s) pendientes del Libro ${bn} a ${lang}`
    );
    try {
      for (let i = 0; i < pending.length; i++) {
        const ch = pending[i];
        if (signal.aborted) break;
        if (i > 0) {
          await waitRpmCooldown(`Cap. ${ch.number} · Idioma ${lang}`, signal);
        }
        await transcreateChapterCore(ch.number, lang, signal);
      }
    } catch (err) {
      handleError(err, 'AGENT_3B', `Agente 3B · Lote ${lang}`, 'low');
    } finally {
      endOperation();
    }
  };

  // ---------------------------------------------------------------------------
  // PHASE 2: Agent 4 Critic QA (thinkingLevel: MEDIUM)
  // ---------------------------------------------------------------------------
  const handleRunCriticQA = async (chapterNumber: number, lang: LanguageCode) => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const chapter = book.chapters.find((c) => c.number === chapterNumber);
    const version = chapter?.versions[lang];
    if (!chapter || !version) return;

    const signal = beginOperation(
      `Agente 4 (Flash-Lite · low) auditando Cap. ${chapterNumber} en ${lang}...`
    );

    try {
      if (lang === 'ES') {
        await draftChapterEsCore(chapterNumber, signal, undefined, undefined, { reviewOnly: true });
        return;
      }
      const priorChronicles = getPriorChronicles(stateRef.current, bn);
      const logId = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_4',
        agentName: `Agente 4 · Crítico QA (Cap. ${chapterNumber} · ${lang})`,
        thinkingLevel: 'low',
        model: 'gemini-3.1-flash-lite',
        status: 'running',
        message: `Evaluando calidad literaria, ritmo, POV (${chapter.pov}) y fluidez en ${lang}...`,
      });

      const qaResp = await editorialApi.criticQA(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
          bookNumber: bn,
          bookTitle: book.title,
          language: lang,
          chapterNumber,
          chapterTitle: version.translatedTitle || chapter.title,
          pov: chapter.pov,
          chapterText: version.text,
          sourceEsText: chapter.versions.ES?.text,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
        },
        signal
      );

      const { usage: qaUsage, ...qa } = qaResp;

      setState((prev) => ({
        ...prev,
        books: {
          ...prev.books,
          [bn]: {
            ...prev.books[bn],
            chapters: prev.books[bn].chapters.map((c) =>
              c.number === chapterNumber && c.versions[lang]
                ? {
                    ...c,
                    versions: {
                      ...c.versions,
                      [lang]: {
                        ...c.versions[lang]!,
                        qaReport: qa,
                      },
                    },
                  }
                : c
            ),
          },
        },
      }));

      updateLog(logId, {
        status: qa.score >= 8 ? 'success' : 'warning',
        model: qaUsage?.model,
        usage: qaUsage,
        scoreLabel: `QA ${lang}: ${qa.score}/10`,
        message: qa.diagnosis,
        detail: [
          `Fortalezas: ${qa.strengths.join('; ')}`,
          `Ajustes: ${qa.issues.join('; ')}`,
          `Notas de regeneración: ${qa.revisionNotes}`,
        ].join('\n\n'),
      });
    } catch (err) {
      handleError(err, 'AGENT_4', `Agente 4 · Crítico QA (${lang})`, 'low');
    } finally {
      endOperation();
    }
  };

  const handleUpdateChapterText = (chapterNumber: number, lang: LanguageCode, newText: string) => {
    const bn = stateRef.current.activeBook;
    setState((prev) => ({
      ...prev,
      books: {
        ...prev.books,
        [bn]: {
          ...prev.books[bn],
          chapters: prev.books[bn].chapters.map((c) =>
            c.number === chapterNumber && c.versions[lang]
              ? {
                  ...c,
                  ...(lang === 'ES' ? { productionRun: undefined, humanValidated: false, humanValidatedAt: undefined } : {}),
                  versions: {
                    ...c.versions,
                    [lang]: {
                      ...c.versions[lang]!,
                      text: newText,
                      wordCount: countWords(newText),
                      updatedAt: new Date().toISOString(),
                      qaReport: undefined,
                      continuitySummary: undefined,
                    },
                  },
                }
              : c
          ),
        },
      },
    }));
  };

  // ---------------------------------------------------------------------------
  // AGENT 5: Saga Transition Bridge (thinkingLevel: HIGH)
  // ---------------------------------------------------------------------------
  const handleCloseBookAndPrepareNext = async () => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const nextNum = bn < 3 ? ((bn + 1) as BookNumber) : null;
    const nextTitle = nextNum ? BOOK_METADATA[nextNum].title : undefined;

    const signal = beginOperation(
      `Agente 5 (medium) consolidando Crónica del Libro ${bn}...`
    );

    try {
      const priorChronicles = getPriorChronicles(stateRef.current, bn);
      const bookDigest = buildBookDigestForChronicle(book);

      const logId = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_5',
        agentName: `Agente 5 · Puente de Saga (Libro ${bn})`,
        thinkingLevel: 'medium',
        status: 'running',
        message: `Sintetizando hechos en Boston/Seattle, edades de Zoe y Maya, estado Ethan–Hannah y cabos abiertos...`,
      });

      const chronicleResp = await editorialApi.bridgeChronicle(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          sharedUniverseSeeds: stateRef.current.sharedUniverseSeeds,
          bookNumber: bn,
          bookTitle: book.title,
          nextBookTitle: nextTitle,
          bookContentDigest: bookDigest,
          editorNotes: getEffectiveEditorNotes(stateRef.current),
        },
        signal
      );

      const { usage: chronicleUsage, ...chronicle } = chronicleResp;

      const consolidatedIndex = Array.isArray(chronicle.parallelCharactersIndex)
        ? chronicle.parallelCharactersIndex
        : [];

      const closedState: SagaState = {
        ...stateRef.current,
        chronicles: {
          ...stateRef.current.chronicles,
          [bn]: chronicle,
        },
        sharedUniverseSeeds:
          consolidatedIndex.length > 0
            ? mergeParallelSeeds(stateRef.current.sharedUniverseSeeds, consolidatedIndex)
            : stateRef.current.sharedUniverseSeeds,
        books: {
          ...stateRef.current.books,
          [bn]: {
            ...stateRef.current.books[bn],
            closed: true,
            closedAt: new Date().toISOString(),
          },
        },
        lastSavedAt: new Date().toISOString(),
      };
      saveSagaState(closedState, activeUniverseIdRef.current);
      stateRef.current = closedState;
      setState(closedState);
      void syncToDriveIfAuthorized(closedState, `Cierre y Crónica del Libro ${bn}`);

      updateLog(logId, {
        status: 'success',
        model: chronicleUsage?.model,
        usage: chronicleUsage,
        scoreLabel: `Crónica + ${consolidatedIndex.length} paralelos`,
        message: nextNum
          ? `Libro ${bn} cerrado. Crónica e Índice de ${consolidatedIndex.length} personajes paralelos inyectados en el Libro ${nextNum}.`
          : `Libro 3 cerrado. Crónica final e Índice de ${consolidatedIndex.length} personajes paralelos consolidados para novelas independientes.`,
        detail: `Zoe: ${chronicle.zoeAgeEnd}\nMaya: ${chronicle.mayaAgeEnd}\nEthan–Hannah: ${chronicle.ethanHannahStatus}\nCabos abiertos:\n- ${chronicle.openThreads.join('\n- ')}\n\nPersonajes paralelos consolidados:\n- ${consolidatedIndex.map((p) => `${p.name} (${p.roleInDailyLife})`).join('\n- ') || 'Ninguno'}`,
      });
    } catch (err) {
      handleError(err, 'AGENT_5', 'Agente 5 · Puente de Saga', 'medium');
    } finally {
      endOperation();
    }
  };

  // ---------------------------------------------------------------------------
  // PHASE 3: Final Book Assembly (Cover, Credits, Dedication, Prologue, Epilogue)
  // ---------------------------------------------------------------------------
  const handleSaveAssembly = (assembly: BookAssemblyData) => {
    const bn = stateRef.current.activeBook;
    const nextState: SagaState = {
      ...stateRef.current,
      books: {
        ...stateRef.current.books,
        [bn]: {
          ...stateRef.current.books[bn],
          assembly: {
            ...assembly,
            updatedAt: new Date().toISOString(),
          },
        },
      },
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, `Ensamblaje Final (Libro ${bn})`);
  };

  const handleGenerateAssemblyDraft = async (currentAssembly: BookAssemblyData) => {
    const bn = stateRef.current.activeBook;
    const book = stateRef.current.books[bn];
    const signal = beginOperation(
      `Fase 3 · Generando borrador editorial (Prólogo, Dedicatoria y Epílogo) para Libro ${bn}...`
    );
    try {
      const priorChronicles = getPriorChronicles(stateRef.current, bn);
      const logId = appendLog({
        bookNumber: bn,
        agentId: 'AGENT_1',
        agentName: `Fase 3 · Ensamblaje Editorial (Libro ${bn})`,
        thinkingLevel: 'low',
        status: 'running',
        message: 'Generando borrador de tagline, dedicatoria, prólogo, epílogo y nota de despedida...',
      });

      const resp = await editorialApi.assembleFrontmatter(
        {
          bible: stateRef.current.bible,
          chronicles: priorChronicles,
          bookNumber: bn,
          bookTitle: book.title,
          bookSubtitle: book.subtitle,
          chapterTitles: book.chapters.map((c) => `Cap. ${c.number} (${c.pov}): ${c.title}`),
          editorNotes: getEffectiveEditorNotes(stateRef.current),
        },
        signal
      );

      const mergedAssembly: BookAssemblyData = {
        ...currentAssembly,
        tagline: resp.tagline || currentAssembly.tagline,
        dedication: resp.dedication || currentAssembly.dedication,
        prologue: resp.prologue || currentAssembly.prologue,
        epilogue: resp.epilogue || currentAssembly.epilogue,
        authorNote: resp.authorNote || currentAssembly.authorNote,
        updatedAt: new Date().toISOString(),
      };

      handleSaveAssembly(mergedAssembly);
      updateLog(logId, {
        status: 'success',
        model: resp.usage?.model,
        usage: resp.usage,
        scoreLabel: 'Fase 3 lista',
        message: 'Borrador de portada, dedicatoria, prólogo, epílogo y nota de autor generado y guardado.',
      });
    } catch (err) {
      handleError(err, 'AGENT_1', 'Fase 3 · Ensamblaje Final', 'low');
    } finally {
      endOperation();
    }
  };

  const handleUpdateBudget = (patch: {
    limitEur?: number;
    initialSpentEur?: number;
    resetTracked?: boolean;
  }) => {
    const prevBudget = stateRef.current.budget;
    const nextBudget = {
      limitEur:
        patch.limitEur !== undefined && Number.isFinite(patch.limitEur) && patch.limitEur >= 0
          ? patch.limitEur
          : (prevBudget?.limitEur ?? defaultBudgetLimitEur),
      initialSpentEur:
        patch.initialSpentEur !== undefined &&
        Number.isFinite(patch.initialSpentEur) &&
        patch.initialSpentEur >= 0
          ? patch.initialSpentEur
          : (prevBudget?.initialSpentEur ?? 0),
      trackedSpentEur: patch.resetTracked ? 0 : (prevBudget?.trackedSpentEur ?? 0),
      updatedAt: new Date().toISOString(),
    };
    const nextState: SagaState = {
      ...stateRef.current,
      budget: nextBudget,
      lastSavedAt: new Date().toISOString(),
    };
    saveSagaState(nextState, activeUniverseIdRef.current);
    stateRef.current = nextState;
    setState(nextState);
    void syncToDriveIfAuthorized(nextState, 'Configuración de Crédito API');
  };

  const currentBook = state.books[state.activeBook];
  const priorChronicles = getPriorChronicles(state, state.activeBook);
  const budgetSummary = getEffectiveBudget(state.budget, defaultBudgetLimitEur);
  const bibleChars = state.bible.length;

  // Wait briefly for /api/health so remote deployments never flash the workspace shell
  if (!authChecked) {
    return (
      <div className="min-h-screen text-[#0f172a] relative overflow-x-hidden flex items-center justify-center p-4">
        <div className="bg-orb-top-left" aria-hidden="true" />
        <div className="bg-orb-bottom-right" aria-hidden="true" />
        <div
          style={{
            background: 'var(--glass-bg-elevated)',
            backdropFilter: 'var(--glass-blur)',
            WebkitBackdropFilter: 'var(--glass-blur)',
            border: '1px solid var(--glass-border)',
            boxShadow: 'var(--glass-shadow)',
          }}
          className="relative z-10 px-6 py-4 rounded-full text-xs font-medium text-[#475569] flex items-center gap-2.5"
        >
          <span className="w-2.5 h-2.5 rounded-full bg-[#0ea5e9] animate-pulse" aria-hidden="true" />
          <span>Inicializando entorno editorial...</span>
        </div>
      </div>
    );
  }

  // Zero login friction in local mode: RemoteAuthGate renders ONLY when server enforces AUTH_MODE=remote
  if (authRequired && !remoteUser) {
    return (
      <RemoteAuthGate
        loading={remoteAuthLoading}
        configured={isFirebaseClientConfigured()}
        error={remoteAuthError}
        onSignIn={() => void handleRemoteSignIn()}
      />
    );
  }

  return (
    <div className="min-h-screen text-[#0f172a] relative overflow-x-hidden">
      {/* Subtle Frost Glassmorphism ambient corner orbs */}
      <div className="bg-orb-top-left" aria-hidden="true" />
      <div className="bg-orb-bottom-right" aria-hidden="true" />

      <div className="app-shell frost-scope relative z-10 px-4 sm:px-6 py-5">
        <TopBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          activeBook={state.activeBook}
          onBookChange={handleBookChange}
          books={state.books}
          chronicles={state.chronicles}
          onExportBackup={handleExportBackup}
          drive={{
            connected: driveConnected,
            connecting: driveConnecting,
            syncing: driveSyncing,
            userEmail: driveUserEmail,
            lastSyncedAt: driveLastSyncedAt,
            autoSyncEnabled: driveAutoSyncAuthorized,
            isSynced: isProjectSynced,
            onConnect: () => void handleConnectGoogleDrive(false),
            onReconnect: () => void handleReconnectDrivePermissions(),
            onManualSave: handleManualSaveDrive,
            onDisconnect: handleDisconnectGoogleDrive,
          }}
          budget={{
            apiKeyReady,
            summary: budgetSummary,
            onUpdateBudget: handleUpdateBudget,
          }}
          universe={{
            activeUniverseId,
            universes: universeIndex,
            switching: universeSwitching,
            creating: universeCreating,
            onSelectUniverse: (id) => void handleSelectUniverse(id),
            onCreateUniverse: handleCreateUniverse,
          }}
          remoteAuth={{
            authRequired,
            userEmail: remoteUser?.email ?? null,
            onSignOut: () => void handleRemoteSignOut(),
            onCloudSync: () => void handleCloudSyncReconcile(),
            syncingCloud: cloudSyncing,
          }}
        />

        {/* Main Editorial Studio — 100% Centered Single-Axis Workspace */}
        <div className="flex-1 w-full">
          <main className="w-full max-w-[1160px] mx-auto min-w-0">
            {isBusy && (() => {
              const label = activeOpLabel || 'Procesando operación con los agentes…';
              const isRetry = /503|429|reintento|saturad|espera/i.test(label);
              const basePct = /Revisor 2B.*vuelta 2/i.test(label)
                ? 90
                : /Revisor 2B/i.test(label)
                  ? 80
                  : /Revisor 2A.*vuelta 2/i.test(label)
                    ? 70
                    : /Revisor 2A/i.test(label)
                      ? 55
                      : /Continuidad global/i.test(label)
                        ? 60
                        : /Corrección conjunta/i.test(label)
                          ? 45
                          : /transcreando|Auditar|Auditoría|Certificación|Ensamblaje|Crónica|Esbozo/i.test(label)
                            ? 50
                            : /Comprobando|Sincroniz|Cargando/i.test(label)
                              ? 40
                              : /Escritura|Redactando/i.test(label)
                                ? 25
                                : /Pausa/i.test(label)
                                  ? 15
                                  : 30;
              // Gently advance up to +12% while waiting inside a long call so the user always sees live progress
              const pct = isRetry ? basePct : Math.min(96, basePct + Math.min(12, Math.floor(busyElapsedSec / 4)));
              const mins = Math.floor(busyElapsedSec / 60);
              const secs = String(busyElapsedSec % 60).padStart(2, '0');
              return (
                <div
                  role="status"
                  aria-live="polite"
                  className={`mb-5 px-5 py-4 rounded-[20px] backdrop-blur-xl border shadow-sm space-y-2.5 ${
                    isRetry
                      ? 'bg-[#f59e0b]/15 border-[#f59e0b]/45 text-[#92400e]'
                      : 'bg-white/80 border-white/90 text-[#0f172a]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 animate-pulse ${
                          isRetry ? 'bg-[#f59e0b]' : 'bg-[#0ea5e9]'
                        }`}
                      />
                      <span className="text-xs font-semibold truncate">{label}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-[#64748b] tabular-nums">{mins}:{secs}</span>
                      <span className="font-mono text-xs font-bold tabular-nums">{pct}%</span>
                      <button
                        type="button"
                        onClick={() => setShowLogDrawer(true)}
                        className="px-3 py-1 rounded-full text-[11px] font-semibold bg-white/85 hover:bg-white text-[#0ea5e9] border border-[#0ea5e9]/35 cursor-pointer"
                      >
                        Ver log en vivo
                      </button>
                      <button
                        type="button"
                        onClick={handleStopOperation}
                        className="px-3 py-1 rounded-full text-[11px] font-semibold bg-[#ef4444]/12 hover:bg-[#ef4444]/20 text-[#b91c1c] border border-[#ef4444]/35 cursor-pointer"
                      >
                        Detener
                      </button>
                    </div>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-slate-200/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isRetry
                          ? 'bg-[#f59e0b] animate-pulse'
                          : 'bg-gradient-to-r from-[#0ea5e9] to-[#8b5cf6] animate-pulse'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })()}
            {activeTab !== 'phase2' && (
              <FreeQuotaPanel isBusy={isBusy} quota={quotaSnapshot} onRefresh={refreshQuota} />
            )}
            {importNotice && (
              <div
                role="status"
                className="mb-6 px-5 py-3.5 rounded-[18px] bg-[#10b981]/12 backdrop-blur-xl border border-[#10b981]/30 text-xs text-[#047857] flex items-center justify-between gap-4 shadow-sm"
              >
                <span className="font-medium leading-relaxed">{importNotice}</span>
                <button
                  type="button"
                  onClick={() => setImportNotice(null)}
                  className="underline text-[11px] shrink-0 text-[#065f46] hover:text-[#0f172a] cursor-pointer"
                >
                  Ocultar
                </button>
              </div>
            )}

            {bannerError && (
              <div
                role="alert"
                className="mb-6 px-5 py-3.5 rounded-[18px] bg-[#ef4444]/12 backdrop-blur-xl border border-[#ef4444]/30 text-xs text-[#b91c1c] flex flex-wrap items-center justify-between gap-3 shadow-sm"
              >
                <span className="leading-relaxed font-medium">{bannerError}</span>
                <div className="flex items-center gap-3 shrink-0">
                  {drivePermissionError && (
                    <button
                      type="button"
                      disabled={driveConnecting}
                      onClick={() => void handleReconnectDrivePermissions()}
                      className="px-3 py-1.5 text-[11px] font-semibold text-white bg-[#0ea5e9] hover:bg-[#0284c7] disabled:opacity-60 rounded-full transition-colors cursor-pointer"
                    >
                      Reconectar / Cambiar permisos Drive
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setBannerError(null);
                      setDrivePermissionError(false);
                    }}
                    className="underline text-[11px] shrink-0 cursor-pointer"
                  >
                    Ocultar
                  </button>
                </div>
              </div>
            )}

          {activeTab === 'bible' && (
            <BibleChroniclesView
              state={state}
              onUpdateBible={handleUpdateBible}
              onUpdateChronicle={handleUpdateChronicle}
              onAddManualSeed={handleAddManualSeed}
              onDeleteSeed={handleDeleteSeed}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          )}

          {activeTab === 'phase1' && (
            <Phase1EscaletaView
              book={currentBook}
              priorChronicles={priorChronicles}
              isBusy={isBusy}
              phase1Progress={phase1Progress}
              editorNotes={state.editorNotes || ''}
              feedbackHistory={state.feedbackHistory || []}
              lastSavedAt={state.lastSavedAt}
              driveConnected={driveConnected}
              bibleChars={bibleChars}
              remainingEur={budgetSummary.remainingEur}
              apiKeyReady={apiKeyReady}
              onSaveEditorNotes={handleSaveEditorNotes}
              onToggleFeedbackHistoryActive={handleToggleFeedbackHistoryActive}
              onDeleteFeedbackHistoryEntry={handleDeleteFeedbackHistoryEntry}
              onAfterPdfExported={handleAfterPhase1PdfExported}
              onRegenerateSampleWithFeedback={(notesOverride) =>
                runPhase1Loop(false, true, notesOverride)
              }
              onChangeTargetChapterCount={handleChangeTargetChapterCount}
              onGenerateAndAuditPhase1={() => runPhase1Loop(currentBook.chapters.length > 0, false)}
              onReauditPhase1={() => runPhase1Loop(true, false)}
              onTranscreateMiniBook={handleTranscreateMiniBook}
              onTranscreateAllMiniBooks={handleTranscreateAllMiniBooks}
              onApprovePhase1={handleApprovePhase1}
              onRevokePhase1Approval={handleRevokePhase1Approval}
              onGoToPhase2={() => setActiveTab('phase2')}
            />
          )}

          {activeTab === 'phase2' && (
            <Phase2ProductionView
              book={currentBook}
              isBusy={isBusy}
              editorNotes={state.editorNotes || ''}
              feedbackHistory={state.feedbackHistory || []}
              driveConnected={driveConnected}
              bibleChars={bibleChars}
              remainingEur={budgetSummary.remainingEur}
              apiKeyReady={apiKeyReady}
              quotaSnapshot={quotaSnapshot}
              quotaPanel={<FreeQuotaPanel isBusy={isBusy} quota={quotaSnapshot} onRefresh={refreshQuota} />}
              globalContinuityPanel={
                <GlobalContinuityPanel
                  state={state}
                  isBusy={isBusy}
                  onReview={handleReviewGlobalContinuity}
                  onAuditDocuments={handleAuditDocuments}
                  documentAudit={documentAudit}
                />
              }
              selectedChapterNumber={phase2ChapterNum}
              maxChapterRounds={maxChapterRounds}
              onChangeMaxChapterRounds={setMaxChapterRounds}
              onSelectChapterNumber={setPhase2ChapterNum}
              onGoToPhase1={() => setActiveTab('phase1')}
              onGoToPhase3={() => setActiveTab('phase3')}
              onSaveEditorNotes={handleSaveEditorNotes}
              onSaveChapterFeedback={handleSaveChapterFeedback}
              onToggleFeedbackHistoryActive={handleToggleFeedbackHistoryActive}
              onDeleteFeedbackHistoryEntry={handleDeleteFeedbackHistoryEntry}
              onProduceSingleChapter={handleProduceSingleChapter}
              onRegenerateChapterWithFeedback={handleRegenerateChapterWithFeedback}
              onValidateChapterAndNext={handleValidateChapterAndNext}
              onCertifyChapterOutline={handleCertifyChapterOutline}
              onDraftChapterEs={handleDraftChapterEs}
              onTranscreateChapter={handleTranscreateChapter}
              onTranscreateChapterAll5={handleTranscreateChapterAll5}
              onRunCriticQA={handleRunCriticQA}
              onReviewGlobalDocuments={handleReviewGlobalContinuity}
              onUpdateChapterText={handleUpdateChapterText}
              onSaveProjectAfterExport={handleSaveProjectAfterExport}
            />
          )}

          {activeTab === 'phase3' && (
            <Phase3AssemblyView
              book={currentBook}
              isBusy={isBusy}
              bibleChars={bibleChars}
              remainingEur={budgetSummary.remainingEur}
              apiKeyReady={apiKeyReady}
              onGoToPhase2={() => setActiveTab('phase2')}
              onSaveAssembly={handleSaveAssembly}
              onGenerateAssemblyDraft={handleGenerateAssemblyDraft}
            />
          )}

          {activeTab === 'export' && (
            <ExportAndCloseView
              universeId={activeUniverseId}
              book={currentBook}
              chronicle={state.chronicles[state.activeBook]}
              bookSeeds={state.sharedUniverseSeeds.filter((s) =>
                s.appearances.some((a) => a.bookNumber === state.activeBook)
              )}
              isBusy={isBusy}
              bibleChars={bibleChars}
              remainingEur={budgetSummary.remainingEur}
              apiKeyReady={apiKeyReady}
              onTranscreateMissingForLanguage={handleTranscreateMissingForLanguage}
              onCloseBookAndPrepareNext={handleCloseBookAndPrepareNext}
              onJumpToBook={(nextNum) => {
                handleBookChange(nextNum);
                setActiveTab('phase1');
              }}
              onSaveProjectAfterExport={handleSaveProjectAfterExport}
            />
          )}
        </main>
        </div>
      </div>

      {/* Floating Pill Toggle for Collapsible Agent Activity Drawer */}
      <button
        type="button"
        onClick={() => setShowLogDrawer((v) => !v)}
        className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-semibold text-[#0f172a] bg-white/88 hover:bg-white border border-white/90 shadow-lg backdrop-blur-xl transition-all cursor-pointer"
        title="Abrir o cerrar el registro de actividad de los agentes"
      >
        <span
          className={`w-2 h-2 rounded-full ${
            isBusy ? 'bg-[#0ea5e9] animate-pulse' : 'bg-[#10b981]'
          }`}
        />
        <span>{showLogDrawer ? 'Cerrar registro' : `Actividad · ${state.logs.length}`}</span>
      </button>

      {showLogDrawer && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/20 backdrop-blur-[2px]"
          onClick={() => setShowLogDrawer(false)}
        >
          <div
            className="w-full max-w-[420px] h-full overflow-y-auto bg-[#f8fafc]/92 backdrop-blur-2xl border-l border-white/90 shadow-2xl p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200/80">
              <span className="text-xs font-mono font-semibold text-[#0f172a]">
                Registro de Agentes ({state.logs.length})
              </span>
              <button
                type="button"
                onClick={() => setShowLogDrawer(false)}
                className="px-3 py-1 rounded-full text-[11px] font-semibold text-[#475569] hover:text-[#0f172a] bg-white/80 border border-slate-200 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            <AgentLogPanel
              logs={state.logs}
              activeBook={state.activeBook}
              isBusy={isBusy}
              activeOperationLabel={activeOpLabel}
              budgetSummary={budgetSummary}
              onStopOperation={handleStopOperation}
              onClearLogs={() => setState((prev) => ({ ...prev, logs: [] }))}
            />
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal before creating or updating Google Drive cloud file */}
      <DriveConfirmModal
        request={driveConfirmRequest}
        isSubmitting={driveSyncing}
        onConfirm={handleConfirmDriveUpload}
        onCancel={handleCancelDriveConfirm}
      />

      {/* Anti-Overwrite Version Conflict Modal (Local vs. Nube) */}
      <SyncConflictModal
        conflict={syncConflict}
        resolving={resolvingConflict}
        onResolve={(direction) => void handleResolveSyncConflict(direction)}
        onCancel={() => setSyncConflict(null)}
      />
    </div>
  );
}
