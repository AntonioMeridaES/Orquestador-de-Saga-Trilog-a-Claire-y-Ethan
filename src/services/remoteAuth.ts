import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  onIdTokenChanged,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import type { UniverseId } from '../types/universe';
import type { SyncDecision, SyncVersionMeta } from './syncConflictPolicy';

export type AuthMode = 'local' | 'remote';

export interface RemoteAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
}

export interface SyncStatusPayload {
  ok: boolean;
  configured: boolean;
  mode: string;
  local: SyncVersionMeta | null;
  remote: SyncVersionMeta | null;
  decision: SyncDecision;
  lastSyncedRevision: string | null;
}

export interface SyncConflictPayload {
  conflict: true;
  universeId: UniverseId;
  local: SyncVersionMeta | null;
  remote: SyncVersionMeta | null;
  lastSyncedRevision: string | null;
  message: string;
}

export type SyncReconcileOutcome =
  | {
      ok: true;
      conflict: false;
      action: 'up_to_date' | 'push_local' | 'pull_remote';
      universeId: UniverseId;
      local: SyncVersionMeta | null;
      remote: SyncVersionMeta | null;
      lastSyncedRevision: string | null;
    }
  | {
      ok: false;
      conflict: true;
      payload: SyncConflictPayload;
    };

// Token stays strictly in memory (never written to localStorage, sessionStorage, or cookies).
let inMemoryIdToken: string | null = null;
let firebaseAuthInstance: Auth | null = null;
let firebaseAppInstance: FirebaseApp | null = null;

function readFirebaseConfig() {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  return {
    apiKey: env.VITE_FIREBASE_API_KEY?.trim() || '',
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
    projectId: env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
    appId: env.VITE_FIREBASE_APP_ID?.trim() || '',
  };
}

export function isFirebaseClientConfigured(): boolean {
  const cfg = readFirebaseConfig();
  return Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

function getOrInitAuth(): Auth {
  if (firebaseAuthInstance) return firebaseAuthInstance;
  const cfg = readFirebaseConfig();
  if (!cfg.apiKey || !cfg.authDomain || !cfg.projectId || !cfg.appId) {
    throw new Error(
      'Faltan variables VITE_FIREBASE_* para habilitar el inicio de sesión con Google en modo remoto.'
    );
  }
  firebaseAppInstance =
    getApps().length > 0 ? getApps()[0]! : initializeApp(cfg);
  firebaseAuthInstance = initializeAuth(firebaseAppInstance, {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  return firebaseAuthInstance;
}

export function getRemoteIdToken(): string | null {
  return inMemoryIdToken;
}

export function setRemoteIdToken(token: string | null): void {
  inMemoryIdToken = token && token.trim() ? token.trim() : null;
}

export function getAuthHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (inMemoryIdToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryIdToken}`);
  }
  return headers;
}

function isSameOriginApiUrl(input: RequestInfo | URL): boolean {
  const rawUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (!rawUrl) return false;
  if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) return true;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  try {
    return new URL(rawUrl, window.location.origin).origin === window.location.origin;
  } catch {
    return false;
  }
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  if (!isSameOriginApiUrl(input)) {
    return fetch(input, init);
  }
  const currentUser = firebaseAuthInstance?.currentUser;
  if (currentUser) {
    try {
      const freshToken = await currentUser.getIdToken();
      setRemoteIdToken(freshToken);
    } catch {
      setRemoteIdToken(null);
    }
  }
  const headers = getAuthHeaders(init?.headers);
  return fetch(input, { ...init, headers });
}

export function initRemoteAuth(
  onUser: (user: RemoteAuthUser) => void,
  onSignedOut: () => void
): () => void {
  if (!isFirebaseClientConfigured()) {
    setRemoteIdToken(null);
    onSignedOut();
    return () => {};
  }
  let auth: Auth;
  try {
    auth = getOrInitAuth();
  } catch {
    setRemoteIdToken(null);
    onSignedOut();
    return () => {};
  }

  return onIdTokenChanged(auth, (fbUser) => {
    if (!fbUser) {
      setRemoteIdToken(null);
      onSignedOut();
      return;
    }
    void fbUser
      .getIdToken()
      .then((token) => {
        setRemoteIdToken(token);
        onUser({
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName,
        });
      })
      .catch(() => {
        setRemoteIdToken(null);
        onSignedOut();
      });
  });
}

export async function signInWithGoogleRemote(): Promise<RemoteAuthUser> {
  const auth = getOrInitAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const token = await cred.user.getIdToken(true);
  setRemoteIdToken(token);
  return {
    uid: cred.user.uid,
    email: cred.user.email,
    displayName: cred.user.displayName,
  };
}

export async function signOutRemote(): Promise<void> {
  setRemoteIdToken(null);
  if (firebaseAuthInstance) {
    await signOut(firebaseAuthInstance).catch(() => {});
  }
}

export async function fetchSyncStatus(universeId: UniverseId): Promise<SyncStatusPayload> {
  const res = await apiFetch(
    `/api/sync/status?universeId=${encodeURIComponent(universeId)}`,
    { cache: 'no-store' }
  );
  const data = (await res.json().catch(() => ({}))) as Partial<SyncStatusPayload> & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `No se pudo consultar el estado de sincronización (${res.status}).`);
  }
  return {
    ok: true,
    configured: Boolean(data.configured),
    mode: data.mode || 'unconfigured',
    local: data.local ?? null,
    remote: data.remote ?? null,
    decision: data.decision ?? 'up_to_date',
    lastSyncedRevision: data.lastSyncedRevision ?? null,
  };
}

export async function reconcileSyncApi(
  universeId: UniverseId,
  direction: 'auto' | 'push' | 'pull' = 'auto'
): Promise<SyncReconcileOutcome> {
  const res = await apiFetch('/api/sync/reconcile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ universeId, direction }),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 409 && data.conflict === true) {
    return {
      ok: false,
      conflict: true,
      payload: {
        conflict: true,
        universeId,
        local: (data.local as SyncVersionMeta | null) ?? null,
        remote: (data.remote as SyncVersionMeta | null) ?? null,
        lastSyncedRevision: typeof data.lastSyncedRevision === 'string' ? data.lastSyncedRevision : null,
        message:
          typeof data.message === 'string'
            ? data.message
            : 'Se han detectado cambios distintos en local y en la nube.',
      },
    };
  }

  if (!res.ok || data.ok !== true) {
    throw new Error(
      typeof data.error === 'string'
        ? data.error
        : typeof data.message === 'string'
          ? data.message
          : `Error al sincronizar versiones (${res.status}).`
    );
  }

  return {
    ok: true,
    conflict: false,
    action: (data.action as 'up_to_date' | 'push_local' | 'pull_remote') ?? 'up_to_date',
    universeId,
    local: (data.local as SyncVersionMeta | null) ?? null,
    remote: (data.remote as SyncVersionMeta | null) ?? null,
    lastSyncedRevision: typeof data.lastSyncedRevision === 'string' ? data.lastSyncedRevision : null,
  };
}
