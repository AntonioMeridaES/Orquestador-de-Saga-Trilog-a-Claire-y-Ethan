import type { BookNumber, SagaState } from '../types/saga';
import {
  DEFAULT_UNIVERSE_ID,
  type CreateUniverseDto,
  type UniverseId,
  type UniverseIndex,
  type UniverseIndexEntry,
} from '../types/universe';
import { apiFetch } from './remoteAuth';

export const DRIVE_REQUIRED_SCOPE = 'local-project-sync';
export const DRIVE_SCOPES = [DRIVE_REQUIRED_SCOPE];
export const DRIVE_FOLDER_NAME = 'data/';
export const DRIVE_SYNC_FILENAME = 'orquestador_saga_claire_y_ethan_cloud.json';

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Error de conexión con el servidor local.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export class DriveInsufficientScopeError extends Error {
  constructor(message = 'Permisos insuficientes en el servidor local.') {
    super(message);
    this.name = 'DriveInsufficientScopeError';
  }
}

export interface DriveFileMetadata {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
  size?: string;
  trashed?: boolean;
  parents?: string[];
  folderId?: string;
}

export interface LocalSyncUser {
  email: string | null;
  displayName: string | null;
}

const LOCAL_USER: LocalSyncUser = {
  email: 'local@proyecto',
  displayName: 'Carpeta del Proyecto (data/)',
};

const loadedRevisionByUniverse = new Map<UniverseId, string | null | undefined>();
const saveConflictByUniverse = new Map<UniverseId, boolean>();
let saveQueue: Promise<unknown> = Promise.resolve();

function syncStateUrl(universeId: UniverseId = DEFAULT_UNIVERSE_ID): string {
  const id = universeId || DEFAULT_UNIVERSE_ID;
  return id === DEFAULT_UNIVERSE_ID
    ? '/api/sync/state'
    : `/api/sync/state?universeId=${encodeURIComponent(id)}`;
}

export function initDriveAuth(
  onUserChanged: (user: LocalSyncUser) => void,
  _onSignedOut?: () => void
): () => void {
  onUserChanged(LOCAL_USER);
  return () => {};
}

export async function signInWithGoogleDrive(
  _options: boolean | { forceConsent?: boolean } = false
): Promise<{ user: LocalSyncUser; accessToken: string }> {
  return { user: LOCAL_USER, accessToken: 'local-sync-token' };
}

export async function signOutGoogleDrive(): Promise<void> {
  // No-op en modo local
}

export function getDriveAccessToken(): string | null {
  return 'local-sync-token';
}

export async function fetchUniverseIndex(): Promise<UniverseIndex> {
  const res = await apiFetch('/api/universes', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`No se pudo cargar el índice de universos (${res.status}).`);
  }
  const data = (await res.json()) as {
    ok?: boolean;
    defaultUniverseId?: string;
    universes?: UniverseIndexEntry[];
    updatedAt?: string;
    error?: string;
  };
  if (!data.ok || !Array.isArray(data.universes)) {
    throw new Error(data.error || 'Respuesta inválida del índice de universos.');
  }
  return {
    defaultUniverseId: data.defaultUniverseId || DEFAULT_UNIVERSE_ID,
    universes: data.universes,
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

export async function createUniverseApi(
  dto: CreateUniverseDto
): Promise<{ universe: UniverseIndexEntry; revision: string }> {
  const res = await apiFetch('/api/universes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dto),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    universe?: UniverseIndexEntry;
    revision?: string;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.universe || !data.revision) {
    throw new Error(data.error || `No se pudo crear el universo (${res.status}).`);
  }
  return { universe: data.universe, revision: data.revision };
}

export async function findCloudBackupFile(
  _accessToken: string,
  universeId: UniverseId = DEFAULT_UNIVERSE_ID
): Promise<DriveFileMetadata | null> {
  try {
    const res = await apiFetch(syncStateUrl(universeId));
    if (res.status === 404) return null;
    if (!res.ok) return null;
    const data = (await res.json()) as { ok: boolean; modifiedTime?: string };
    if (!data.ok) return null;
    return {
      id: `local-sync-file:${universeId}`,
      name: universeId === DEFAULT_UNIVERSE_ID ? DRIVE_SYNC_FILENAME : `universes/${universeId}/state.json`,
      mimeType: 'application/json',
      modifiedTime: data.modifiedTime,
    };
  } catch {
    return null;
  }
}

export async function loadUniverseStateOrNull(
  universeId: UniverseId = DEFAULT_UNIVERSE_ID
): Promise<{ rawJson: string; modifiedTime: string | null } | null> {
  const id = universeId || DEFAULT_UNIVERSE_ID;
  const res = await apiFetch(syncStateUrl(id), { cache: 'no-store' });
  if (res.status === 404) {
    return null;
  }
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    state?: SagaState;
    error?: string;
    revision?: string;
    modifiedTime?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `No se pudo cargar el universo «${id}» (${res.status}).`);
  }
  if (!data.ok || !data.state) {
    throw new Error(data.error || 'Archivo de estado local vacío o inválido.');
  }
  if (!data.revision) {
    throw new Error('El servidor no permite un guardado protegido. Reinicia la aplicación.');
  }
  loadedRevisionByUniverse.set(id, data.revision);
  saveConflictByUniverse.set(id, false);
  return { rawJson: JSON.stringify(data.state), modifiedTime: data.modifiedTime || null };
}

export async function downloadCloudBackupFile(
  _accessToken: string,
  _fileId: string,
  universeId: UniverseId = DEFAULT_UNIVERSE_ID
): Promise<string> {
  const id = universeId || DEFAULT_UNIVERSE_ID;
  const res = await apiFetch(syncStateUrl(id), { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`No se pudo cargar el estado local (${res.status})`);
  }
  const data = (await res.json()) as {
    ok: boolean;
    state?: SagaState;
    error?: string;
    revision?: string;
  };
  if (!data.ok || !data.state) {
    throw new Error(data.error || 'Archivo de estado local vacío o inválido.');
  }
  if (!data.revision) {
    throw new Error('El servidor no permite un guardado protegido. Reinicia la aplicación.');
  }
  loadedRevisionByUniverse.set(id, data.revision);
  saveConflictByUniverse.set(id, false);
  return JSON.stringify(data.state);
}

export async function uploadCloudBackupFile(
  _accessToken: string,
  state: SagaState,
  _existingFileId?: string | null,
  universeId: UniverseId = DEFAULT_UNIVERSE_ID
): Promise<DriveFileMetadata> {
  const id = universeId || DEFAULT_UNIVERSE_ID;
  // Serialize saves from this page; another page must not replace its project snapshot.
  const previous = saveQueue;
  let release!: () => void;
  saveQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous.catch(() => {});
  try {
    if (saveConflictByUniverse.get(id)) {
      throw new Error(
        'Guardado bloqueado por conflicto. Conserva tu feedback y pulsa «Recargar del Proyecto».'
      );
    }
    let loadedRevision = loadedRevisionByUniverse.get(id);
    if (loadedRevision === undefined) {
      const probe = await apiFetch(syncStateUrl(id), { cache: 'no-store' });
      if (probe.status !== 404) {
        throw new Error(
          'Carga primero la versión guardada con «Recargar del Proyecto»; no se ha sobrescrito ningún dato.'
        );
      }
      loadedRevision = null;
      loadedRevisionByUniverse.set(id, null);
    }
    const res = await apiFetch('/api/sync/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ universeId: id, state, baseRevision: loadedRevision }),
    });
    if (res.status === 409) {
      saveConflictByUniverse.set(id, true);
      throw new Error((await res.json()).error || 'Conflicto de guardado: recarga el proyecto.');
    }
    if (!res.ok) {
      throw new Error(`No se pudo guardar el estado local (${res.status})`);
    }
    const data = (await res.json()) as {
      ok: boolean;
      modifiedTime?: string;
      error?: string;
      revision?: string;
    };
    if (!data.ok) {
      throw new Error(data.error || 'Error guardando el estado local.');
    }
    if (!data.revision) {
      saveConflictByUniverse.set(id, true);
      throw new Error('Guardado sin revisión verificable. Recarga el proyecto.');
    }
    loadedRevisionByUniverse.set(id, data.revision);
    return {
      id: `local-sync-file:${id}`,
      name: id === DEFAULT_UNIVERSE_ID ? DRIVE_SYNC_FILENAME : `universes/${id}/state.json`,
      mimeType: 'application/json',
      modifiedTime: data.modifiedTime,
    };
  } finally {
    release();
  }
}

export function shouldLoadCloudOverLocal(
  localState: SagaState,
  cloudState: SagaState,
  _cloudModifiedTime?: string
): { loadCloud: boolean; reason: string } {
  const countContent = (s: SagaState) => {
    let score = 0;
    for (const b of [1, 2, 3] as BookNumber[]) {
      const book = s.books?.[b];
      if (!book) continue;
      score += (book.chapters?.length ?? 0) * 2;
      for (const ch of book.chapters ?? []) {
        if (ch.versions?.ES?.text?.trim()) score += 5;
        if (ch.versions?.EN?.text?.trim()) score += 3;
        if (ch.synopsis?.trim()) score += 1;
      }
    }
    return score;
  };

  const cloudScore = countContent(cloudState);
  const localScore = countContent(localState);
  if (localScore === 0 && cloudScore > 0) {
    return { loadCloud: true, reason: 'local-empty' };
  }
  if (cloudScore > localScore) {
    return { loadCloud: true, reason: 'cloud-more-progress' };
  }
  if (cloudScore < localScore) {
    // More cached drafts do not authorize replacing newer project directives.
    return { loadCloud: true, reason: 'project-authoritative' };
  }
  return { loadCloud: true, reason: 'cloud-newer' };
}
