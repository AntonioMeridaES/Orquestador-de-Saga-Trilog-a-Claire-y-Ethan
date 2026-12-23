import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { SagaState } from '../src/types/saga';
import type { UniverseId } from '../src/types/universe';
import {
  decideSyncAction,
  extractSyncMeta,
  type SyncDecision,
  type SyncVersionMeta,
} from '../src/services/syncConflictPolicy';
import { stateRevision } from './stateRevision';
import { assertValidUniverseId, UniverseRepository } from './universeRepository';

export type SyncDirection = 'auto' | 'push' | 'pull';
export type CloudAdapterMode = 'unconfigured' | 'memory' | 'file' | 'firebase';

export interface CloudSyncContext {
  ownerUid?: string;
  bearerToken?: string;
}

export interface CloudSyncSnapshot {
  universeId: UniverseId;
  revision: string;
  updatedAt: string;
  meta: SyncVersionMeta;
  state: SagaState;
}

export interface CloudSyncStoreAdapter {
  readonly mode: CloudAdapterMode;
  readonly configured: boolean;
  getRemoteMeta(universeId: UniverseId, ctx?: CloudSyncContext): Promise<SyncVersionMeta | null>;
  getRemoteSnapshot(universeId: UniverseId, ctx?: CloudSyncContext): Promise<CloudSyncSnapshot | null>;
  putRemoteSnapshot(snapshot: CloudSyncSnapshot, ctx?: CloudSyncContext): Promise<SyncVersionMeta>;
}

export interface SyncStatusResponse {
  configured: boolean;
  mode: CloudAdapterMode;
  local: SyncVersionMeta | null;
  remote: SyncVersionMeta | null;
  decision: SyncDecision;
  lastSyncedRevision: string | null;
}

export interface SyncReconcileResult {
  action: 'up_to_date' | 'push_local' | 'pull_remote';
  universeId: UniverseId;
  local: SyncVersionMeta | null;
  remote: SyncVersionMeta | null;
  lastSyncedRevision: string | null;
  backupPath?: string;
}

export class CloudSyncError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'CloudSyncError';
    this.status = status;
  }
}

export class CloudSyncConflictError extends CloudSyncError {
  readonly conflict = true;
  readonly local: SyncVersionMeta | null;
  readonly remote: SyncVersionMeta | null;
  readonly lastSyncedRevision: string | null;

  constructor(
    local: SyncVersionMeta | null,
    remote: SyncVersionMeta | null,
    lastSyncedRevision: string | null,
    message = 'Se detectaron cambios distintos en local y en la nube. Confirma manualmente qué versión deseas conservar antes de sobrescribir.'
  ) {
    super(409, message);
    this.name = 'CloudSyncConflictError';
    this.local = local;
    this.remote = remote;
    this.lastSyncedRevision = lastSyncedRevision;
  }
}

const MAX_DECOMPRESSED_STATE_BYTES = 32 * 1024 * 1024;
const CLOUD_FETCH_TIMEOUT_MS = 15_000;
const SAFE_OWNER_SCOPE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function safeOwnerScope(ownerUid?: string): string {
  if (ownerUid === undefined || ownerUid === '') return 'local';
  if (typeof ownerUid !== 'string' || !SAFE_OWNER_SCOPE_RE.test(ownerUid)) {
    throw new CloudSyncError(400, 'Identificador de propietario inválido.');
  }
  return ownerUid;
}

function assertSnapshotIntegrity(raw: string, expectedRevision: string): void {
  if (stateRevision(raw) !== expectedRevision) {
    throw new CloudSyncError(
      502,
      'Integridad comprometida: la revisión de la copia remota no coincide con sus metadatos.'
    );
  }
}

function atomicWriteFile(targetPath: string, data: Buffer | string): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  try {
    if (typeof data === 'string') {
      fs.writeFileSync(tmpPath, data, 'utf-8');
    } else {
      fs.writeFileSync(tmpPath, data);
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Best-effort temp cleanup
    }
    throw err;
  }
}

function assertContained(rootDir: string, targetPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new CloudSyncError(400, 'Ruta de sincronización fuera del directorio permitido.');
  }
  return resolvedTarget;
}

export class UnconfiguredCloudSyncAdapter implements CloudSyncStoreAdapter {
  readonly mode = 'unconfigured' as const;
  readonly configured = false;

  async getRemoteMeta(): Promise<SyncVersionMeta | null> {
    return null;
  }

  async getRemoteSnapshot(): Promise<CloudSyncSnapshot | null> {
    return null;
  }

  async putRemoteSnapshot(): Promise<SyncVersionMeta> {
    throw new CloudSyncError(
      503,
      'Sincronización cloud no configurada. Define FIREBASE_PROJECT_ID y FIREBASE_STORAGE_BUCKET.'
    );
  }
}

export class InMemoryCloudSyncAdapter implements CloudSyncStoreAdapter {
  readonly mode = 'memory' as const;
  readonly configured = true;
  private readonly metas = new Map<string, SyncVersionMeta>();
  private readonly snapshots = new Map<string, string>();
  metaReads = 0;
  snapshotReads = 0;

  private key(universeId: UniverseId, ctx?: CloudSyncContext): string {
    return `${safeOwnerScope(ctx?.ownerUid)}:${assertValidUniverseId(universeId)}`;
  }

  async getRemoteMeta(universeId: UniverseId, ctx?: CloudSyncContext): Promise<SyncVersionMeta | null> {
    this.metaReads += 1;
    const found = this.metas.get(this.key(universeId, ctx));
    return found ? { ...found } : null;
  }

  async getRemoteSnapshot(universeId: UniverseId, ctx?: CloudSyncContext): Promise<CloudSyncSnapshot | null> {
    this.snapshotReads += 1;
    const k = this.key(universeId, ctx);
    const meta = this.metas.get(k);
    const raw = this.snapshots.get(k);
    if (!meta || !raw) return null;
    assertSnapshotIntegrity(raw, meta.revision);
    const state = JSON.parse(raw) as SagaState;
    return {
      universeId,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      meta: { ...meta },
      state,
    };
  }

  async putRemoteSnapshot(snapshot: CloudSyncSnapshot, ctx?: CloudSyncContext): Promise<SyncVersionMeta> {
    const k = this.key(snapshot.universeId, ctx);
    const raw = JSON.stringify(snapshot.state, null, 2);
    const revision = stateRevision(raw);
    const updatedAt = snapshot.updatedAt || new Date().toISOString();
    const meta = extractSyncMeta(snapshot.state, revision, 'remote', updatedAt);
    this.snapshots.set(k, raw);
    this.metas.set(k, meta);
    return { ...meta };
  }
}

export class FileCloudSyncAdapter implements CloudSyncStoreAdapter {
  readonly mode = 'file' as const;
  readonly configured = true;
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private universeDir(universeId: UniverseId, ctx?: CloudSyncContext): string {
    const safeId = assertValidUniverseId(universeId);
    const scope = safeOwnerScope(ctx?.ownerUid);
    return assertContained(this.baseDir, path.resolve(this.baseDir, scope, safeId));
  }

  async getRemoteMeta(universeId: UniverseId, ctx?: CloudSyncContext): Promise<SyncVersionMeta | null> {
    const dir = this.universeDir(universeId, ctx);
    const metaPath = assertContained(dir, path.resolve(dir, 'meta.json'));
    if (!fs.existsSync(metaPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as SyncVersionMeta;
    return { ...parsed, source: 'remote' };
  }

  async getRemoteSnapshot(universeId: UniverseId, ctx?: CloudSyncContext): Promise<CloudSyncSnapshot | null> {
    const meta = await this.getRemoteMeta(universeId, ctx);
    if (!meta) return null;
    const dir = this.universeDir(universeId, ctx);
    const gzPath = assertContained(dir, path.resolve(dir, 'state.json.gz'));
    if (!fs.existsSync(gzPath)) return null;
    const raw = gunzipSync(fs.readFileSync(gzPath), {
      maxOutputLength: MAX_DECOMPRESSED_STATE_BYTES,
    }).toString('utf-8');
    assertSnapshotIntegrity(raw, meta.revision);
    const state = JSON.parse(raw) as SagaState;
    return {
      universeId,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      meta,
      state,
    };
  }

  async putRemoteSnapshot(snapshot: CloudSyncSnapshot, ctx?: CloudSyncContext): Promise<SyncVersionMeta> {
    const dir = this.universeDir(snapshot.universeId, ctx);
    const raw = JSON.stringify(snapshot.state, null, 2);
    const revision = stateRevision(raw);
    const updatedAt = new Date().toISOString();
    const meta = extractSyncMeta(snapshot.state, revision, 'remote', updatedAt);
    const gzPath = assertContained(dir, path.resolve(dir, 'state.json.gz'));
    const metaPath = assertContained(dir, path.resolve(dir, 'meta.json'));
    atomicWriteFile(gzPath, gzipSync(Buffer.from(raw, 'utf-8')));
    atomicWriteFile(metaPath, JSON.stringify(meta, null, 2));
    return meta;
  }
}

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
}

async function readCloudErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string };
      const msg =
        typeof parsed?.error === 'string'
          ? parsed.error
          : typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : '';
      if (msg) return `HTTP ${res.status}: ${msg.slice(0, 180)}`;
    } catch {
      // Non-JSON error body
    }
    return `HTTP ${res.status}: ${text.replace(/\s+/g, ' ').trim().slice(0, 180)}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

export class FirebaseCloudSyncAdapter implements CloudSyncStoreAdapter {
  readonly mode = 'firebase' as const;
  readonly configured = true;
  private readonly projectId: string;
  private readonly bucket: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: { projectId: string; bucket: string; fetchImpl?: typeof fetch }) {
    this.projectId = options.projectId.trim();
    this.bucket = options.bucket.trim();
    this.fetchImpl = options.fetchImpl || fetch;
  }

  private resolveBearer(ctx?: CloudSyncContext): string {
    const token = ctx?.bearerToken?.trim();
    if (!token) {
      throw new CloudSyncError(
        401,
        'Se requiere un token Firebase válido para sincronizar con la nube.'
      );
    }
    return token;
  }

  private resolveUid(ctx?: CloudSyncContext): string {
    const uid = ctx?.ownerUid?.trim();
    if (!uid) {
      throw new CloudSyncError(401, 'Usuario autenticado requerido para sincronizar con Firebase.');
    }
    return safeOwnerScope(uid);
  }

  private firestoreDocUrl(uid: string, universeId: UniverseId): string {
    const safeId = assertValidUniverseId(universeId);
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(this.projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}/universes/${encodeURIComponent(safeId)}`;
  }

  private storageObjectPath(uid: string, universeId: UniverseId): string {
    return `users/${uid}/universes/${assertValidUniverseId(universeId)}/state.json.gz`;
  }

  async getRemoteMeta(universeId: UniverseId, ctx?: CloudSyncContext): Promise<SyncVersionMeta | null> {
    const uid = this.resolveUid(ctx);
    const token = this.resolveBearer(ctx);
    const res = await this.fetchImpl(this.firestoreDocUrl(uid, universeId), {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(CLOUD_FETCH_TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const detail = await readCloudErrorDetail(res);
      throw new CloudSyncError(
        res.status === 401 || res.status === 403 ? res.status : 502,
        `No se pudieron consultar los metadatos remotos (${detail}).`
      );
    }
    const doc = (await res.json()) as { fields?: Record<string, FirestoreFieldValue> };
    const f = doc.fields || {};
    const revision = f.revision?.stringValue || '';
    if (!revision) return null;
    return {
      revision,
      updatedAt: f.updatedAt?.stringValue || new Date(0).toISOString(),
      draftedChapters: Number(f.draftedChapters?.integerValue) || 0,
      validatedChapters: Number(f.validatedChapters?.integerValue) || 0,
      totalWords: Number(f.totalWords?.integerValue) || 0,
      source: 'remote',
    };
  }

  async getRemoteSnapshot(universeId: UniverseId, ctx?: CloudSyncContext): Promise<CloudSyncSnapshot | null> {
    const meta = await this.getRemoteMeta(universeId, ctx);
    if (!meta) return null;
    const uid = this.resolveUid(ctx);
    const token = this.resolveBearer(ctx);
    const objectPath = this.storageObjectPath(uid, universeId);
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(this.bucket)}/o/${encodeURIComponent(objectPath)}?alt=media`;
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Firebase ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(CLOUD_FETCH_TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const detail = await readCloudErrorDetail(res);
      throw new CloudSyncError(
        res.status === 401 || res.status === 403 ? res.status : 502,
        `No se pudo descargar la copia de la nube (${detail}).`
      );
    }
    const compressed = Buffer.from(await res.arrayBuffer());
    const raw = gunzipSync(compressed, {
      maxOutputLength: MAX_DECOMPRESSED_STATE_BYTES,
    }).toString('utf-8');
    assertSnapshotIntegrity(raw, meta.revision);
    const state = JSON.parse(raw) as SagaState;
    return {
      universeId,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      meta,
      state,
    };
  }

  async putRemoteSnapshot(snapshot: CloudSyncSnapshot, ctx?: CloudSyncContext): Promise<SyncVersionMeta> {
    const uid = this.resolveUid(ctx);
    const token = this.resolveBearer(ctx);
    const safeId = assertValidUniverseId(snapshot.universeId);
    const raw = JSON.stringify(snapshot.state, null, 2);
    const revision = stateRevision(raw);
    const updatedAt = new Date().toISOString();
    const meta = extractSyncMeta(snapshot.state, revision, 'remote', updatedAt);
    const objectPath = this.storageObjectPath(uid, safeId);
    const gzipped = gzipSync(Buffer.from(raw, 'utf-8'));

    // 1. Upload compressed L2 state snapshot to Firebase Storage
    const uploadUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(this.bucket)}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`;
    const storageRes = await this.fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Firebase ${token}`,
        'Content-Type': 'application/gzip',
      },
      body: gzipped,
      signal: AbortSignal.timeout(CLOUD_FETCH_TIMEOUT_MS),
    });
    if (!storageRes.ok) {
      const detail = await readCloudErrorDetail(storageRes);
      throw new CloudSyncError(
        storageRes.status === 401 || storageRes.status === 403 ? storageRes.status : 502,
        `No se pudo subir el estado comprimido a Firebase Storage (${detail}).`
      );
    }

    // 2. Update L0/L1 metadata pointer in Firestore (1 single write, zero N+1)
    const firestoreRes = await this.fetchImpl(this.firestoreDocUrl(uid, safeId), {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(CLOUD_FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        fields: {
          ownerUid: { stringValue: uid },
          universeId: { stringValue: safeId },
          revision: { stringValue: meta.revision },
          updatedAt: { stringValue: meta.updatedAt },
          draftedChapters: { integerValue: String(meta.draftedChapters) },
          validatedChapters: { integerValue: String(meta.validatedChapters) },
          totalWords: { integerValue: String(meta.totalWords) },
          storagePath: { stringValue: objectPath },
        },
      }),
    });
    if (!firestoreRes.ok) {
      const detail = await readCloudErrorDetail(firestoreRes);
      throw new CloudSyncError(
        firestoreRes.status === 401 || firestoreRes.status === 403 ? firestoreRes.status : 502,
        `No se pudo actualizar el índice de versión en Firestore (${detail}).`
      );
    }

    return meta;
  }
}

export function createDefaultCloudStoreAdapter(
  env: NodeJS.ProcessEnv = process.env
): CloudSyncStoreAdapter {
  const localDir = env.CLOUD_SYNC_LOCAL_DIR?.trim();
  if (localDir) {
    return new FileCloudSyncAdapter(localDir);
  }
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const bucket = env.FIREBASE_STORAGE_BUCKET?.trim();
  if (projectId && bucket) {
    return new FirebaseCloudSyncAdapter({ projectId, bucket });
  }
  return new UnconfiguredCloudSyncAdapter();
}

interface SyncLedgerEntry {
  revision: string;
  syncedAt: string;
}

export interface CloudSyncServiceOptions {
  adapter?: CloudSyncStoreAdapter;
  ledgerPath?: string | null;
  recoveryDir?: string;
}

export class CloudSyncService {
  private readonly repo: UniverseRepository;
  private readonly adapter: CloudSyncStoreAdapter;
  private readonly ledgerPath: string | null;
  private readonly recoveryDir: string;
  private readonly memoryLedger = new Map<string, SyncLedgerEntry>();

  constructor(repo: UniverseRepository, options: CloudSyncServiceOptions = {}) {
    this.repo = repo;
    this.adapter = options.adapter ?? createDefaultCloudStoreAdapter();
    this.ledgerPath =
      options.ledgerPath === undefined
        ? path.resolve(process.cwd(), 'data', 'universes', 'sync-ledger.json')
        : options.ledgerPath;
    this.recoveryDir = options.recoveryDir
      ? path.resolve(options.recoveryDir)
      : path.resolve(process.cwd(), 'data', 'recovery');
  }

  private ledgerKey(universeId: UniverseId, ctx?: CloudSyncContext): string {
    return `${safeOwnerScope(ctx?.ownerUid)}:${assertValidUniverseId(universeId)}`;
  }

  private readLedger(): Record<string, SyncLedgerEntry> {
    if (this.ledgerPath === null) {
      return Object.fromEntries(this.memoryLedger.entries());
    }
    if (!fs.existsSync(this.ledgerPath)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(this.ledgerPath, 'utf-8')) as Record<string, SyncLedgerEntry>;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private getLastSyncedRevision(universeId: UniverseId, ctx?: CloudSyncContext): string | null {
    const key = this.ledgerKey(universeId, ctx);
    const entry = this.readLedger()[key];
    return entry && typeof entry.revision === 'string' ? entry.revision : null;
  }

  setLastSyncedRevision(universeId: UniverseId, revision: string, ctx?: CloudSyncContext): void {
    const key = this.ledgerKey(universeId, ctx);
    const entry: SyncLedgerEntry = { revision, syncedAt: new Date().toISOString() };
    if (this.ledgerPath === null) {
      this.memoryLedger.set(key, entry);
      return;
    }
    const ledger = this.readLedger();
    ledger[key] = entry;
    atomicWriteFile(this.ledgerPath, JSON.stringify(ledger, null, 2));
  }

  async getStatus(universeId: UniverseId, ctx?: CloudSyncContext): Promise<SyncStatusResponse> {
    const safeId = assertValidUniverseId(universeId);
    const loaded = this.repo.getState(safeId);
    const local = loaded
      ? extractSyncMeta(loaded.state, loaded.revision, 'local', loaded.modifiedTime)
      : null;
    const lastSyncedRevision = this.getLastSyncedRevision(safeId, ctx);

    if (!this.adapter.configured) {
      return {
        configured: false,
        mode: this.adapter.mode,
        local,
        remote: null,
        decision: 'up_to_date',
        lastSyncedRevision,
      };
    }

    const remote = await this.adapter.getRemoteMeta(safeId, ctx);
    const decision = decideSyncAction(local, remote, lastSyncedRevision);
    return {
      configured: true,
      mode: this.adapter.mode,
      local,
      remote,
      decision,
      lastSyncedRevision,
    };
  }

  async reconcile(
    universeId: UniverseId,
    options: {
      direction?: SyncDirection;
      forceDirection?: 'push' | 'pull';
      ownerUid?: string;
      bearerToken?: string;
    } = {}
  ): Promise<SyncReconcileResult> {
    const safeId = assertValidUniverseId(universeId);
    const ctx: CloudSyncContext = {
      ownerUid: options.ownerUid,
      bearerToken: options.bearerToken,
    };

    if (!this.adapter.configured) {
      throw new CloudSyncError(
        503,
        'Sincronización cloud no configurada en el servidor.'
      );
    }

    const loaded = this.repo.getState(safeId);
    const local = loaded
      ? extractSyncMeta(loaded.state, loaded.revision, 'local', loaded.modifiedTime)
      : null;
    const remote = await this.adapter.getRemoteMeta(safeId, ctx);
    const lastSyncedRevision = this.getLastSyncedRevision(safeId, ctx);

    const requestedDirection: SyncDirection =
      options.forceDirection ?? options.direction ?? 'auto';

    let targetAction: 'up_to_date' | 'push_local' | 'pull_remote';
    if (requestedDirection === 'push') {
      targetAction = 'push_local';
    } else if (requestedDirection === 'pull') {
      targetAction = 'pull_remote';
    } else {
      const decision = decideSyncAction(local, remote, lastSyncedRevision);
      if (decision === 'conflict') {
        throw new CloudSyncConflictError(local, remote, lastSyncedRevision);
      }
      targetAction = decision;
    }

    if (targetAction === 'up_to_date') {
      if (local && remote && local.revision === remote.revision && lastSyncedRevision !== local.revision) {
        this.setLastSyncedRevision(safeId, local.revision, ctx);
      }
      return {
        action: 'up_to_date',
        universeId: safeId,
        local,
        remote,
        lastSyncedRevision: local?.revision ?? lastSyncedRevision,
      };
    }

    if (targetAction === 'push_local') {
      if (!loaded || !local) {
        throw new CloudSyncError(404, `No existe estado local para el universo «${safeId}».`);
      }
      const pushedMeta = await this.adapter.putRemoteSnapshot(
        {
          universeId: safeId,
          revision: loaded.revision,
          updatedAt: loaded.modifiedTime,
          meta: local,
          state: loaded.state,
        },
        ctx
      );
      this.setLastSyncedRevision(safeId, pushedMeta.revision, ctx);
      return {
        action: 'push_local',
        universeId: safeId,
        local,
        remote: pushedMeta,
        lastSyncedRevision: pushedMeta.revision,
      };
    }

    // Pull remote -> local with automatic safety backup if local exists and differs
    const remoteSnap = await this.adapter.getRemoteSnapshot(safeId, ctx);
    if (!remoteSnap) {
      throw new CloudSyncError(404, `No existe copia remota para el universo «${safeId}».`);
    }

    let backupPath: string | undefined;
    if (loaded && loaded.revision !== remoteSnap.revision) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const targetBackup = assertContained(
        this.recoveryDir,
        path.resolve(this.recoveryDir, `pre-pull-${safeId}-${stamp}-${randomUUID().slice(0, 8)}.json`)
      );
      atomicWriteFile(targetBackup, loaded.raw);
      backupPath = targetBackup;
    }

    const saved = this.repo.saveState(
      safeId,
      remoteSnap.state,
      loaded ? loaded.revision : null
    );
    this.setLastSyncedRevision(safeId, saved.revision, ctx);
    const updatedLocal = extractSyncMeta(
      remoteSnap.state,
      saved.revision,
      'local',
      saved.modifiedTime
    );
    return {
      action: 'pull_remote',
      universeId: safeId,
      local: updatedLocal,
      remote: remoteSnap.meta,
      lastSyncedRevision: saved.revision,
      backupPath,
    };
  }
}
