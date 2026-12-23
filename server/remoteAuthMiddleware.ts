import { createVerify } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export type AuthMode = 'local' | 'remote';

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface RequestAuthUser {
  uid: string;
  email: string;
}

export type IdTokenVerifier = (idToken: string) => Promise<VerifiedAuthUser>;

declare global {
  namespace Express {
    interface Request {
      authUser?: RequestAuthUser;
      authToken?: string;
    }
  }
}

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_ID_TOKEN_BYTES = 8192;
const CLOCK_SKEW_SECONDS = 60;
const MIN_CERT_REFRESH_COOLDOWN_MS = 30_000;
const CERT_FETCH_TIMEOUT_MS = 15_000;

export function getAuthMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  const raw = env.AUTH_MODE;
  if (raw === undefined || raw.trim() === '') return 'local';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'local' || normalized === 'remote') return normalized;
  throw new Error(`AUTH_MODE inválido: «${raw}». Solo se permite "local" o "remote".`);
}

export function parseAllowedEmails(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw || typeof raw !== 'string') return result;
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim().toLowerCase();
    if (clean) result.add(clean);
  }
  return result;
}

function decodeBase64UrlJson<T>(segment: string, label: string): T {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error(`Segmento ${label} inválido en token.`);
  }
  const jsonText = Buffer.from(segment, 'base64url').toString('utf-8');
  const parsed: unknown = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Estructura ${label} inválida en token.`);
  }
  return parsed as T;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 300;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(86_400, parsed) : 300;
}

export interface GoogleVerifierOptions {
  projectId: string;
  certsUrl?: string;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

/**
 * Cryptographically verifies Firebase Auth ID Tokens (RS256) against Google's
 * official public X.509 certificates without requiring extra runtime dependencies.
 */
export function createGoogleIdTokenVerifier(options: GoogleVerifierOptions): IdTokenVerifier {
  const projectId = options.projectId.trim();
  const certsUrl = options.certsUrl || GOOGLE_SECURETOKEN_CERTS_URL;
  const fetchImpl = options.fetchImpl || fetch;
  const nowMs = options.nowMs || (() => Date.now());

  let cachedCerts: Record<string, string> = {};
  let cacheExpiresAtMs = 0;
  let lastFetchAtMs = 0;

  async function loadCerts(forceRefresh = false): Promise<Record<string, string>> {
    const now = nowMs();
    if (!forceRefresh && Object.keys(cachedCerts).length > 0 && now < cacheExpiresAtMs) {
      return cachedCerts;
    }
    if (forceRefresh && Object.keys(cachedCerts).length > 0 && now - lastFetchAtMs < MIN_CERT_REFRESH_COOLDOWN_MS) {
      return cachedCerts;
    }

    const res = await fetchImpl(certsUrl, {
      cache: 'no-store',
      signal: AbortSignal.timeout(CERT_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error('No se pudieron obtener los certificados públicos de autenticación.');
    }
    const body = (await res.json()) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('Certificados públicos inválidos.');
    }
    const nextCerts: Record<string, string> = {};
    for (const [kid, pem] of Object.entries(body as Record<string, unknown>)) {
      if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
        nextCerts[kid] = pem;
      }
    }
    if (Object.keys(nextCerts).length === 0) {
      throw new Error('Lista de certificados públicos vacía.');
    }
    cachedCerts = nextCerts;
    lastFetchAtMs = now;
    cacheExpiresAtMs = now + parseMaxAgeSeconds(res.headers.get('cache-control')) * 1000;
    return cachedCerts;
  }

  return async (idToken: string): Promise<VerifiedAuthUser> => {
    if (!projectId) {
      throw new Error('FIREBASE_PROJECT_ID no configurado.');
    }
    if (typeof idToken !== 'string' || idToken.length === 0 || idToken.length > MAX_ID_TOKEN_BYTES) {
      throw new Error('Token inválido.');
    }
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new Error('Formato JWT inválido.');
    }
    const [headerB64, payloadB64, signatureB64] = parts;
    const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64, 'header');
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
      throw new Error('Algoritmo o kid no soportado.');
    }

    let certs = await loadCerts(false);
    let certPem = certs[header.kid];
    if (!certPem) {
      certs = await loadCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) {
      throw new Error('Clave pública no encontrada.');
    }

    if (!/^[A-Za-z0-9_-]+$/.test(signatureB64)) {
      throw new Error('Firma inválida.');
    }
    const signature = Buffer.from(signatureB64, 'base64url');
    const signingInput = `${headerB64}.${payloadB64}`;
    const verifier = createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();
    const signatureOk = verifier.verify(certPem, signature);
    if (!signatureOk) {
      throw new Error('Firma RS256 inválida.');
    }

    const payload = decodeBase64UrlJson<{
      aud?: unknown;
      iss?: unknown;
      sub?: unknown;
      exp?: unknown;
      iat?: unknown;
      auth_time?: unknown;
      email?: unknown;
      email_verified?: unknown;
    }>(payloadB64, 'payload');

    const nowSec = Math.floor(nowMs() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${projectId}`;

    if (payload.aud !== projectId) {
      throw new Error('Audiencia inválida.');
    }
    if (payload.iss !== expectedIssuer) {
      throw new Error('Emisor inválido.');
    }
    if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
      throw new Error('Identificador de usuario inválido.');
    }
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
      throw new Error('Token expirado.');
    }
    if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
      throw new Error('Fecha de emisión inválida.');
    }
    if (
      payload.auth_time !== undefined &&
      (typeof payload.auth_time !== 'number' ||
        !Number.isFinite(payload.auth_time) ||
        payload.auth_time > nowSec + CLOCK_SKEW_SECONDS)
    ) {
      throw new Error('auth_time inválido.');
    }
    if (typeof payload.email !== 'string' || !payload.email.trim()) {
      throw new Error('El token no contiene email.');
    }

    return {
      uid: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
    };
  };
}

export interface RemoteAuthMiddlewareOptions {
  mode?: AuthMode;
  allowedEmails?: string | Iterable<string>;
  projectId?: string;
  verifyIdToken?: IdTokenVerifier;
}

function resolveRequestApiPath(req: Request): string {
  const joined = req.baseUrl ? `${req.baseUrl}${req.path}` : req.path;
  const collapsed = joined.replace(/\/+/g, '/').replace(/\/+$/, '');
  return (collapsed || '/').toLowerCase();
}

function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
  return match && match[1] ? match[1] : null;
}

export function createRemoteAuthMiddleware(options: RemoteAuthMiddlewareOptions = {}) {
  const envProjectId = options.projectId ?? process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
  const defaultVerifier =
    !options.verifyIdToken && envProjectId
      ? createGoogleIdTokenVerifier({ projectId: envProjectId })
      : null;

  const getAllowedSet = (): Set<string> => {
    if (options.allowedEmails === undefined) {
      return parseAllowedEmails(process.env.ALLOWED_GOOGLE_EMAILS);
    }
    if (typeof options.allowedEmails === 'string') {
      return parseAllowedEmails(options.allowedEmails);
    }
    const set = new Set<string>();
    for (const entry of options.allowedEmails) {
      const clean = String(entry || '').trim().toLowerCase();
      if (clean) set.add(clean);
    }
    return set;
  };

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const mode = options.mode ?? getAuthMode();
    const token = extractBearerToken(req.headers.authorization);
    if (mode !== 'remote') {
      // In local mode, never require login — but if a Bearer token is supplied (e.g. clicking "Sync Nube"
      // against Firebase from localhost), verify it and populate req.authUser/req.authToken.
      const verifier = options.verifyIdToken ?? defaultVerifier;
      if (token && verifier) {
        try {
          const verified = await verifier(token);
          const normalizedEmail =
            typeof verified?.email === 'string' ? verified.email.trim().toLowerCase() : '';
          const allowedEmails = getAllowedSet();
          if (
            verified?.emailVerified === true &&
            normalizedEmail &&
            allowedEmails.size > 0 &&
            allowedEmails.has(normalizedEmail)
          ) {
            req.authUser = { uid: verified.uid, email: normalizedEmail };
            req.authToken = token;
          }
        } catch {
          // Ignore invalid optional token in local mode; endpoints requiring Firebase auth will return 401.
        }
      }
      next();
      return;
    }

    const apiPath = resolveRequestApiPath(req);
    if (req.method === 'GET' && apiPath === '/api/health') {
      next();
      return;
    }

    // Never trust spoofable headers (x-user-email, x-user-role) or client storage claims.
    if (!token) {
      res.status(401).json({
        ok: false,
        error: 'Autenticación requerida. Inicia sesión con tu cuenta Google.',
      });
      return;
    }

    const verifier = options.verifyIdToken ?? defaultVerifier;
    if (!verifier) {
      res.status(503).json({
        ok: false,
        error: 'Autenticación remota no configurada en el servidor.',
      });
      return;
    }

    let verified: VerifiedAuthUser;
    try {
      verified = await verifier(token);
    } catch {
      res.status(401).json({
        ok: false,
        error: 'Token de autenticación inválido o caducado.',
      });
      return;
    }

    if (!verified || verified.emailVerified !== true) {
      res.status(403).json({
        ok: false,
        error: 'La cuenta Google debe tener el correo electrónico verificado.',
      });
      return;
    }

    const normalizedEmail = typeof verified.email === 'string' ? verified.email.trim().toLowerCase() : '';
    const allowedEmails = getAllowedSet();
    if (!normalizedEmail || allowedEmails.size === 0 || !allowedEmails.has(normalizedEmail)) {
      res.status(403).json({
        ok: false,
        error: 'Esta cuenta Google no está autorizada para acceder a este entorno.',
      });
      return;
    }

    req.authUser = {
      uid: verified.uid,
      email: normalizedEmail,
    };
    req.authToken = token;
    next();
  };
}
