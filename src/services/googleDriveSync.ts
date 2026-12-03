import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import type { BookNumber, SagaState } from '../types/saga';

export const DRIVE_REQUIRED_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_SCOPES = [DRIVE_REQUIRED_SCOPE];
export const DRIVE_FOLDER_NAME = 'Libro_Trilogía «Claire y Ethan»';
export const DRIVE_SYNC_FILENAME = 'orquestador_saga_claire_y_ethan_cloud.json';

// Non-sensitive Google Drive resource IDs created by this app (NEVER store OAuth tokens here)
export const DRIVE_FOLDER_ID_STORAGE_KEY = 'orquestador_drive_folder_id';
export const DRIVE_FILE_ID_STORAGE_KEY = 'orquestador_drive_file_id';

// Resilient eager lookup: works identically when firebase-applet-config.json exists,
// and prevents a fatal blank-screen crash if the file is ever missing during container restore.
const firebaseConfigModules = import.meta.glob<FirebaseOptions>('../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
});
const firebaseConfig: FirebaseOptions | null =
  Object.values(firebaseConfigModules)[0] ?? null;

let cachedAuthInstance: Auth | null = null;

function getDriveAuth(): Auth | null {
  if (cachedAuthInstance) return cachedAuthInstance;
  if (!firebaseConfig || !firebaseConfig.apiKey) return null;
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  cachedAuthInstance = getAuth(app);
  return cachedAuthInstance;
}

// In-memory ONLY OAuth access token cache (never persist OAuth access tokens in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedDriveFolderId: string | null = null;
let cachedDriveFileId: string | null = null;

export class DriveAuthExpiredError extends Error {
  constructor(
    message = 'Tu sesión de Google Drive ha expirado. Pulsa «Reconectar / Cambiar permisos Drive» para renovar el acceso.'
  ) {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export class DriveInsufficientScopeError extends Error {
  constructor(
    message = 'El token de Google no incluye el permiso de Google Drive (drive.file). Pulsa «Reconectar / Cambiar permisos Drive» y marca la casilla de acceso a archivos de Google Drive creados por esta app.'
  ) {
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

// ---------------------------------------------------------------------------
// Safe localStorage helpers for app-created Drive resource IDs ONLY
// (Never touches `orquestador_saga_claire_y_ethan_v1` nor stores OAuth tokens)
// ---------------------------------------------------------------------------
export function getStoredDriveFolderId(): string | null {
  try {
    const val = localStorage.getItem(DRIVE_FOLDER_ID_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function setStoredDriveFolderId(folderId: string | null): void {
  cachedDriveFolderId = folderId;
  try {
    if (folderId) {
      localStorage.setItem(DRIVE_FOLDER_ID_STORAGE_KEY, folderId);
    } else {
      localStorage.removeItem(DRIVE_FOLDER_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode issues
  }
}

export function getStoredDriveFileId(): string | null {
  try {
    const val = localStorage.getItem(DRIVE_FILE_ID_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function setStoredDriveFileId(fileId: string | null): void {
  cachedDriveFileId = fileId;
  try {
    if (fileId) {
      localStorage.setItem(DRIVE_FILE_ID_STORAGE_KEY, fileId);
    } else {
      localStorage.removeItem(DRIVE_FILE_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode issues
  }
}

function createDriveProvider(forceConsent: boolean): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  // Always request explicit consent so Google issues a token containing `drive.file`
  // instead of silently reusing an older basic sign-in token lacking Drive scope.
  provider.setCustomParameters({
    prompt: forceConsent ? 'consent select_account' : 'consent',
    include_granted_scopes: 'true',
  });
  return provider;
}

/**
 * Verifies with Google's tokeninfo endpoint that the issued OAuth access token
 * actually contains `https://www.googleapis.com/auth/drive.file`.
 */
async function verifyTokenHasDriveFileScope(accessToken: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) {
      // If tokeninfo explicitly rejects the token as invalid (400/401), treat as missing scope
      if (res.status === 400 || res.status === 401) {
        return false;
      }
      // Transient network/server error: let the Drive API call be the final arbiter
      return true;
    }
    const info = (await res.json()) as { scope?: string };
    const grantedScopes = (info.scope || '').split(/\s+/).filter(Boolean);
    return (
      grantedScopes.includes(DRIVE_REQUIRED_SCOPE) ||
      grantedScopes.includes('https://www.googleapis.com/auth/drive')
    );
  } catch {
    // Network/CORS fallback: let Drive API handleDriveResponse verify the token
    return true;
  }
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  const auth = getDriveAuth();
  if (!auth) {
    cachedAccessToken = null;
    onAuthFailure?.();
    return () => {};
  }
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function signInWithGoogleDrive(options?: {
  forceConsent?: boolean;
}): Promise<{ user: User; accessToken: string }> {
  const auth = getDriveAuth();
  if (!auth) {
    throw new Error(
      'La configuración de Google OAuth (firebase-applet-config.json) no está disponible en este entorno.'
    );
  }
  const forceConsent = Boolean(options?.forceConsent);
  try {
    isSigningIn = true;
    if (forceConsent) {
      cachedAccessToken = null;
      await auth.signOut().catch(() => undefined);
    }

    const provider = createDriveProvider(forceConsent);
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (!credential?.accessToken) {
      cachedAccessToken = null;
      throw new DriveInsufficientScopeError(
        'No se obtuvo el token de acceso de Google Drive. Pulsa «Reconectar / Cambiar permisos Drive» y otorga el permiso solicitado en la ventana de Google.'
      );
    }

    const hasDriveFileScope = await verifyTokenHasDriveFileScope(credential.accessToken);
    if (!hasDriveFileScope) {
      cachedAccessToken = null;
      await auth.signOut().catch(() => undefined);
      throw new DriveInsufficientScopeError(
        'La cuenta de Google conectada no otorgó el permiso de Google Drive (drive.file). Pulsa «Reconectar / Cambiar permisos Drive» y marca la casilla de acceso a archivos de Google Drive creados por la aplicación.'
      );
    }

    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  const auth = getDriveAuth();
  if (auth) {
    await auth.signOut();
  }
  cachedAccessToken = null;
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedDriveFileId(): string | null {
  return cachedDriveFileId ?? getStoredDriveFileId();
}

export function clearCachedDriveIds(): void {
  setStoredDriveFolderId(null);
  setStoredDriveFileId(null);
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function isInsufficientScopePayload(status: number, errText: string): boolean {
  if (status !== 403) return false;
  return /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficientPermissions|insufficient authentication scopes|PERMISSION_DENIED.*scope/i.test(
    errText
  );
}

async function handleDriveResponse(res: Response, actionLabel: string): Promise<Response> {
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (isInsufficientScopePayload(res.status, errText)) {
      cachedAccessToken = null;
      throw new DriveInsufficientScopeError();
    }
    throw new Error(
      `Error de Google Drive (${res.status}) al ${actionLabel}: ${errText || res.statusText}`
    );
  }
  return res;
}

/**
 * Fetches metadata directly by ID for a resource previously created by this app.
 * Returns `null` if the resource no longer exists (404) or was moved to Trash.
 * Still surfaces 401 / 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT errors immediately.
 */
async function getDriveResourceById(
  accessToken: string,
  resourceId: string
): Promise<DriveFileMetadata | null> {
  const url =
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resourceId)}` +
    `?fields=id,name,mimeType,modifiedTime,size,trashed,parents`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 404) {
    return null;
  }

  if (res.status === 403) {
    const errText = await res.text().catch(() => '');
    if (isInsufficientScopePayload(403, errText)) {
      cachedAccessToken = null;
      throw new DriveInsufficientScopeError();
    }
    // 403 not caused by scope (e.g. user switched Google accounts and cannot read another account's fileId)
    return null;
  }

  await handleDriveResponse(res, 'verificar el recurso guardado en Google Drive');
  const meta = (await res.json()) as DriveFileMetadata;
  if (meta.trashed) {
    return null;
  }
  return meta;
}

/**
 * Ensures the app-created folder `Libro_Trilogía «Claire y Ethan»` exists using ONLY:
 * 1) The `orquestador_drive_folder_id` stored in localStorage (verified by ID), OR
 * 2) Direct creation via `files.create` (NEVER queries pre-existing user folders with `files.list`).
 */
export async function ensureAppCreatedFolder(accessToken: string): Promise<string> {
  const storedFolderId = cachedDriveFolderId ?? getStoredDriveFolderId();
  if (storedFolderId) {
    const existing = await getDriveResourceById(accessToken, storedFolderId);
    if (existing?.id && existing.mimeType === 'application/vnd.google-apps.folder') {
      setStoredDriveFolderId(existing.id);
      return existing.id;
    }
    // Stale/deleted/other-account folder ID — clear and create a fresh app-owned folder
    setStoredDriveFolderId(null);
  }

  const res = await handleDriveResponse(
    await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }),
    `crear la carpeta «${DRIVE_FOLDER_NAME}»`
  );

  const created = (await res.json()) as DriveFileMetadata;
  setStoredDriveFolderId(created.id);
  return created.id;
}

/**
 * Locates `orquestador_saga_claire_y_ethan_cloud.json` strictly within files created by this app:
 * 1) Checks `orquestador_drive_file_id` from localStorage directly by ID.
 * 2) If missing/stale, runs a narrow `files.list` ONLY over non-trashed app-created files
 *    (`name='orquestador_saga_claire_y_ethan_cloud.json' and trashed=false`), without searching
 *    pre-existing user folders or `'root' in parents`.
 */
export async function findCloudBackupFile(accessToken: string): Promise<DriveFileMetadata | null> {
  // 1. Direct lookup using saved app-created fileId in localStorage
  const storedFileId = cachedDriveFileId ?? getStoredDriveFileId();
  if (storedFileId) {
    const verified = await getDriveResourceById(accessToken, storedFileId);
    if (verified?.id) {
      setStoredDriveFileId(verified.id);
      const parentId = verified.parents?.[0];
      if (parentId && !getStoredDriveFolderId()) {
        setStoredDriveFolderId(parentId);
      }
      return { ...verified, folderId: parentId || getStoredDriveFolderId() || undefined };
    }
    // File was deleted, trashed, or belongs to a different Google account
    setStoredDriveFileId(null);
  }

  // 2. Narrow lookup ONLY among app-created non-trashed files (compatible with `drive.file`)
  const escapedFile = escapeDriveQueryValue(DRIVE_SYNC_FILENAME);
  const query = `name='${escapedFile}' and trashed=false`;
  const url =
    `https://www.googleapis.com/drive/v3/files` +
    `?q=${encodeURIComponent(query)}` +
    `&spaces=drive&fields=files(id,name,modifiedTime,size,parents)&orderBy=modifiedTime%20desc&pageSize=5`;

  const res = await handleDriveResponse(
    await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
    `buscar ${DRIVE_SYNC_FILENAME} creado por la app`
  );

  const data = (await res.json()) as { files?: DriveFileMetadata[] };
  const match = data.files && data.files.length > 0 ? data.files[0] : null;
  if (match?.id) {
    setStoredDriveFileId(match.id);
    const parentId = match.parents?.[0];
    if (parentId) {
      setStoredDriveFolderId(parentId);
    }
    return { ...match, folderId: parentId };
  }

  return null;
}

/**
 * Downloads the JSON string content of the cloud sync file from Google Drive.
 */
export async function downloadCloudBackupFile(
  accessToken: string,
  fileId: string
): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await handleDriveResponse(
    await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }),
    'descargar el archivo de sincronización'
  );
  return res.text();
}

/**
 * Creates or updates `orquestador_saga_claire_y_ethan_cloud.json` inside the app-created folder
 * `Libro_Trilogía «Claire y Ethan»`, persisting `orquestador_drive_folder_id` and
 * `orquestador_drive_file_id` in localStorage.
 * Only called after explicit user confirmation.
 */
export async function uploadCloudBackupFile(
  accessToken: string,
  state: SagaState,
  existingFileId?: string | null
): Promise<DriveFileMetadata> {
  const payload: SagaState = {
    ...state,
    logs: state.logs.slice(0, 250),
    lastSavedAt: new Date().toISOString(),
  };
  const jsonContent = JSON.stringify(payload, null, 2);

  let targetId = existingFileId ?? cachedDriveFileId ?? getStoredDriveFileId();

  if (targetId) {
    const patchUrl =
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(targetId)}` +
      `?uploadType=media&fields=id,name,modifiedTime,size,parents`;

    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: jsonContent,
    });

    if (patchRes.status === 404) {
      // File was deleted externally — clear stale ID and fall through to create a fresh copy
      setStoredDriveFileId(null);
      targetId = null;
    } else {
      await handleDriveResponse(patchRes, `actualizar ${DRIVE_SYNC_FILENAME} en Google Drive`);
      const updated = (await patchRes.json()) as DriveFileMetadata;
      setStoredDriveFileId(updated.id);
      const parentId = updated.parents?.[0];
      if (parentId) {
        setStoredDriveFolderId(parentId);
      }
      return { ...updated, folderId: parentId || getStoredDriveFolderId() || undefined };
    }
  }

  // Create app-owned folder (or reuse stored `orquestador_drive_folder_id`) and upload new file inside it
  const folderId = await ensureAppCreatedFolder(accessToken);

  const boundary = `orquestador_saga_${Date.now().toString(36)}`;
  const metadata = {
    name: DRIVE_SYNC_FILENAME,
    mimeType: 'application/json',
    parents: [folderId],
  };

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');

  const createUrl =
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size,parents';

  const createRes = await handleDriveResponse(
    await fetch(createUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }),
    `crear ${DRIVE_SYNC_FILENAME} dentro de «${DRIVE_FOLDER_NAME}»`
  );

  const created = (await createRes.json()) as DriveFileMetadata;
  setStoredDriveFileId(created.id);
  setStoredDriveFolderId(folderId);
  return { ...created, folderId };
}

export function countSagaProgressUnits(state: SagaState): number {
  let units = 0;
  if (state.editorNotes?.trim()) units += 1;
  for (const num of [1, 2, 3] as BookNumber[]) {
    const book = state.books[num];
    if (!book) continue;
    units += book.chapters.length;
    if (book.phase1Approved) units += 10;
    if (book.assembly?.updatedAt) units += 8;
    for (const ch of book.chapters) {
      if (ch.miniBookExcerpts?.ES?.trim()) units += 3;
      if (ch.detailedOutline?.trim()) units += 2;
      if (ch.humanValidated) units += 6;
      if (ch.chapterFeedback?.trim()) units += 1;
      units += Object.keys(ch.versions || {}).length * 5;
    }
    if (state.chronicles[num]) units += 15;
  }
  return units;
}

export function shouldLoadCloudOverLocal(
  localState: SagaState,
  cloudState: SagaState,
  cloudModifiedTime?: string
): { loadCloud: boolean; reason: 'local-empty' | 'cloud-newer' | 'cloud-more-progress' | 'local-newer' } {
  const localUnits = countSagaProgressUnits(localState);
  const cloudUnits = countSagaProgressUnits(cloudState);

  if (localUnits === 0 && cloudUnits > 0) {
    return { loadCloud: true, reason: 'local-empty' };
  }

  const localTs = Date.parse(localState.lastSavedAt || '') || 0;
  const cloudStateTs = Date.parse(cloudState.lastSavedAt || '') || 0;
  const cloudDriveTs = Date.parse(cloudModifiedTime || '') || 0;
  const cloudTs = Math.max(cloudStateTs, cloudDriveTs);

  if (cloudUnits > localUnits && cloudTs >= localTs - 5000) {
    return { loadCloud: true, reason: 'cloud-more-progress' };
  }

  if (cloudTs > localTs + 2000 && cloudUnits >= localUnits) {
    return { loadCloud: true, reason: 'cloud-newer' };
  }

  return { loadCloud: false, reason: 'local-newer' };
}
