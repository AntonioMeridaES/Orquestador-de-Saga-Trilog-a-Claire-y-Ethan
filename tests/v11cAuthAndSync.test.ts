import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import type { AddressInfo } from 'node:net';
import type { SagaState } from '../src/types/saga';
import {
  decideSyncAction,
  extractSyncMeta,
  type SyncVersionMeta,
} from '../src/services/syncConflictPolicy';
import {
  createGoogleIdTokenVerifier,
  createRemoteAuthMiddleware,
  getAuthMode,
  parseAllowedEmails,
} from '../server/remoteAuthMiddleware';
import {
  CloudSyncConflictError,
  CloudSyncError,
  CloudSyncService,
  FileCloudSyncAdapter,
  InMemoryCloudSyncAdapter,
  UnconfiguredCloudSyncAdapter,
} from '../server/cloudSyncService';
import { UniverseRepository } from '../server/universeRepository';
import { stateRevision } from '../server/stateRevision';
import { DEFAULT_UNIVERSE_ID } from '../src/types/universe';

function makeSandbox(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saga-v11c-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeSampleState(draftedCount: number, validatedCount: number, marker = 'base'): SagaState {
  const chapters = Array.from({ length: draftedCount }, (_, idx) => {
    const number = idx + 1;
    const text = `Capítulo ${number} (${marker}) con contenido narrativo de prueba.`;
    return {
      number,
      title: `Capítulo ${number}`,
      pov: (number % 2 === 1 ? 'Claire' : 'Ethan') as 'Claire' | 'Ethan',
      timePlane: 'Presente (Otoño 2024)',
      targetWords: 2500,
      synopsis: `Sinopsis ${number}`,
      microStory: `Micro ${number}`,
      foreshadowingSeed: `Semilla ${number}`,
      humanValidated: number <= validatedCount,
      versions: {
        ES: {
          text,
          wordCount: text.split(/\s+/).length,
          updatedAt: '2026-12-22T14:00:00.000Z',
        },
      },
    };
  });

  return {
    version: 3,
    activeBook: 1,
    bible: `# Biblia (${marker})`,
    bibleSourceName: 'Biblia.md',
    chronicles: {},
    sharedUniverseSeeds: [],
    books: {
      1: {
        bookNumber: 1,
        title: 'El Eco de las Palabras no Dichas',
        subtitle: 'Boston',
        targetChapterCount: 44,
        miniBooks: {},
        phase1Approved: true,
        chapters,
        closed: false,
      },
      2: {
        bookNumber: 2,
        title: 'Libro 2',
        subtitle: '',
        targetChapterCount: 40,
        miniBooks: {},
        phase1Approved: false,
        chapters: [],
        closed: false,
      },
      3: {
        bookNumber: 3,
        title: 'Libro 3',
        subtitle: '',
        targetChapterCount: 40,
        miniBooks: {},
        phase1Approved: false,
        chapters: [],
        closed: false,
      },
    },
    logs: [],
    editorNotes: '',
    feedbackHistory: [],
    lastSavedAt: '2026-12-22T14:00:00.000Z',
  };
}

function makeMockReq(opts: {
  method?: string;
  path?: string;
  baseUrl?: string;
  headers?: Record<string, string>;
}): Request {
  return {
    method: opts.method ?? 'GET',
    path: opts.path ?? '/universes',
    baseUrl: opts.baseUrl ?? '/api',
    headers: opts.headers ?? {},
  } as unknown as Request;
}

function runMiddleware(
  mw: ReturnType<typeof createRemoteAuthMiddleware>,
  req: Request
): Promise<{ nextCalled: boolean; statusCode: number; body: Record<string, unknown> | null }> {
  return new Promise((resolve) => {
    let settled = false;
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: Record<string, unknown>) {
        if (!settled) {
          settled = true;
          resolve({ nextCalled: false, statusCode, body: payload });
        }
        return res;
      },
    } as unknown as Response;

    void mw(req, res, () => {
      if (!settled) {
        settled = true;
        resolve({ nextCalled: true, statusCode: 200, body: null });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// 1. Version Sync Policy (src/services/syncConflictPolicy.ts)
// ---------------------------------------------------------------------------
test('v1.1c extractSyncMeta accurately summarizes drafted, validated, words and UTC timestamp', () => {
  const state = makeSampleState(19, 8, 'claire');
  const meta = extractSyncMeta(state, 'rev-abc', 'local');
  assert.equal(meta.revision, 'rev-abc');
  assert.equal(meta.source, 'local');
  assert.equal(meta.draftedChapters, 19);
  assert.equal(meta.validatedChapters, 8);
  assert.ok(meta.totalWords > 100);
  assert.equal(meta.updatedAt, '2026-12-22T14:00:00.000Z');
});

test('v1.1c decideSyncAction covers up_to_date, push_local, pull_remote, and anti-overwrite conflict', () => {
  const base: SyncVersionMeta = {
    revision: 'rev-1',
    updatedAt: '2026-12-22T12:00:00.000Z',
    draftedChapters: 10,
    validatedChapters: 5,
    totalWords: 20000,
    source: 'local',
  };

  // Identical revisions -> up_to_date
  assert.equal(
    decideSyncAction(base, { ...base, source: 'remote' }, 'rev-1'),
    'up_to_date'
  );

  // Remote unchanged since last sync and local progressed -> push_local
  assert.equal(
    decideSyncAction(
      { ...base, revision: 'rev-2', draftedChapters: 11, validatedChapters: 6 },
      { ...base, source: 'remote' },
      'rev-1'
    ),
    'push_local'
  );

  // Local unchanged since last sync and remote moved -> pull_remote
  assert.equal(
    decideSyncAction(
      base,
      { ...base, source: 'remote', revision: 'rev-remote', draftedChapters: 12, validatedChapters: 7 },
      'rev-1'
    ),
    'pull_remote'
  );

  // Both diverged -> conflict (never silently overwrite!)
  assert.equal(
    decideSyncAction(
      { ...base, revision: 'rev-local-div', draftedChapters: 12, validatedChapters: 6 },
      { ...base, source: 'remote', revision: 'rev-remote-div', draftedChapters: 12, validatedChapters: 7 },
      'rev-1'
    ),
    'conflict'
  );

  // No common base revision -> conflict
  assert.equal(
    decideSyncAction(
      { ...base, revision: 'rev-a' },
      { ...base, source: 'remote', revision: 'rev-b' },
      null
    ),
    'conflict'
  );

  // Regression guard: less-advanced client cannot overwrite more-advanced remote even if remote == lastSyncedRevision
  assert.equal(
    decideSyncAction(
      { ...base, revision: 'rev-regressed', draftedChapters: 8, validatedChapters: 3 },
      { ...base, source: 'remote', revision: 'rev-1', draftedChapters: 10, validatedChapters: 5 },
      'rev-1'
    ),
    'conflict'
  );

  // Null combinations
  assert.equal(decideSyncAction(null, null, null), 'up_to_date');
  assert.equal(decideSyncAction(base, null, null), 'push_local');
  assert.equal(decideSyncAction(null, { ...base, source: 'remote' }, null), 'pull_remote');
});

// ---------------------------------------------------------------------------
// 2. Backend Security Middleware L2 (server/remoteAuthMiddleware.ts)
// ---------------------------------------------------------------------------
test('v1.1c remoteAuthMiddleware keeps local mode completely passwordless', async () => {
  const mw = createRemoteAuthMiddleware({ mode: 'local' });
  const result = await runMiddleware(mw, makeMockReq({ path: '/universes' }));
  assert.equal(result.nextCalled, true);
  assert.equal(result.statusCode, 200);
});

test('v1.1c remoteAuthMiddleware enforces Bearer token, email_verified, and allowlist in remote mode', async () => {
  const mw = createRemoteAuthMiddleware({
    mode: 'remote',
    allowedEmails: 'Autor@Example.com, editor@example.com',
    verifyIdToken: async (token) => {
      if (token === 'valid-allowed') {
        return { uid: 'uid-1', email: 'autor@example.com', emailVerified: true };
      }
      if (token === 'valid-unverified') {
        return { uid: 'uid-2', email: 'autor@example.com', emailVerified: false };
      }
      if (token === 'valid-intruder') {
        return { uid: 'uid-3', email: 'intruder@evil.com', emailVerified: true };
      }
      throw new Error('invalid token');
    },
  });

  // Health endpoint stays public
  const health = await runMiddleware(
    mw,
    makeMockReq({ method: 'GET', path: '/health' })
  );
  assert.equal(health.nextCalled, true);

  // Missing token -> 401
  const missing = await runMiddleware(mw, makeMockReq({ path: '/universes' }));
  assert.equal(missing.nextCalled, false);
  assert.equal(missing.statusCode, 401);

  // Forged x-user-email / x-user-role headers without valid token -> 401
  const forged = await runMiddleware(
    mw,
    makeMockReq({
      path: '/universes',
      headers: {
        'x-user-email': 'autor@example.com',
        'x-user-role': 'admin',
      },
    })
  );
  assert.equal(forged.nextCalled, false);
  assert.equal(forged.statusCode, 401);

  // Invalid token -> 401
  const badToken = await runMiddleware(
    mw,
    makeMockReq({
      path: '/universes',
      headers: { authorization: 'Bearer tampered.jwt.token' },
    })
  );
  assert.equal(badToken.nextCalled, false);
  assert.equal(badToken.statusCode, 401);

  // Valid token with unverified email -> 403
  const unverified = await runMiddleware(
    mw,
    makeMockReq({
      path: '/universes',
      headers: { authorization: 'Bearer valid-unverified' },
    })
  );
  assert.equal(unverified.nextCalled, false);
  assert.equal(unverified.statusCode, 403);

  // Verified Google account NOT in allowlist -> 403
  const intruder = await runMiddleware(
    mw,
    makeMockReq({
      path: '/universes',
      headers: { authorization: 'Bearer valid-intruder' },
    })
  );
  assert.equal(intruder.nextCalled, false);
  assert.equal(intruder.statusCode, 403);

  // Allowlisted verified Google account (case-insensitive) -> 200 / next() + req.authUser set
  const okReq = makeMockReq({
    path: '/universes',
    headers: { authorization: 'Bearer valid-allowed' },
  });
  const allowed = await runMiddleware(mw, okReq);
  assert.equal(allowed.nextCalled, true);
  assert.equal(allowed.statusCode, 200);
  assert.deepEqual(okReq.authUser, { uid: 'uid-1', email: 'autor@example.com' });
  assert.equal(parseAllowedEmails('A@B.COM, c@d.com ; e@f.com').size, 3);
});

test('v1.1c remoteAuthMiddleware fails closed when ALLOWED_GOOGLE_EMAILS is empty', async () => {
  const mw = createRemoteAuthMiddleware({
    mode: 'remote',
    allowedEmails: '',
    verifyIdToken: async () => ({
      uid: 'uid-1',
      email: 'someone@example.com',
      emailVerified: true,
    }),
  });
  const res = await runMiddleware(
    mw,
    makeMockReq({ headers: { authorization: 'Bearer any-valid' } })
  );
  assert.equal(res.nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('v1.1c createGoogleIdTokenVerifier rejects unsigned/malformed tokens before trusting claims', async () => {
  const verifier = createGoogleIdTokenVerifier({
    projectId: 'demo-project',
    fetchImpl: async () => {
      throw new Error('Should not reach network for alg=none');
    },
  });
  const fakeHeader = Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url');
  const fakePayload = Buffer.from(
    JSON.stringify({ email: 'autor@example.com', email_verified: true })
  ).toString('base64url');
  await assert.rejects(() => verifier(`${fakeHeader}.${fakePayload}.sig`));
  await assert.rejects(() => verifier('not-a-jwt'));
});

// ---------------------------------------------------------------------------
// 3. CloudSyncService (server/cloudSyncService.ts)
// ---------------------------------------------------------------------------
test('v1.1c CloudSyncService reports unconfigured cleanly without failing status check', async (t) => {
  const root = makeSandbox(t);
  const repo = new UniverseRepository(root);
  const state = makeSampleState(3, 1, 'initial');
  repo.saveState(DEFAULT_UNIVERSE_ID, state, null);

  const service = new CloudSyncService(repo, {
    adapter: new UnconfiguredCloudSyncAdapter(),
    ledgerPath: null,
  });

  const status = await service.getStatus(DEFAULT_UNIVERSE_ID);
  assert.equal(status.configured, false);
  assert.equal(status.mode, 'unconfigured');
  assert.equal(status.local?.draftedChapters, 3);
  assert.equal(status.remote, null);

  await assert.rejects(
    () => service.reconcile(DEFAULT_UNIVERSE_ID, { direction: 'auto' }),
    (err: unknown) => err instanceof CloudSyncError && err.status === 503
  );
});

test('v1.1c CloudSyncService uses O(1) L0/L1 status, blocks overwrite with 409, and resolves pull/push safely', async (t) => {
  const root = makeSandbox(t);
  const repo = new UniverseRepository(root);
  const adapter = new InMemoryCloudSyncAdapter();
  const recoveryDir = path.join(root, 'data', 'recovery');
  const service = new CloudSyncService(repo, {
    adapter,
    ledgerPath: path.join(root, 'data', 'universes', 'sync-ledger.json'),
    recoveryDir,
  });

  // Initial local state (5 drafted, 2 validated)
  const localV1 = makeSampleState(5, 2, 'v1');
  const savedV1 = repo.saveState(DEFAULT_UNIVERSE_ID, localV1, null);

  // Status reads only L0/L1 meta (zero L2 snapshot downloads)
  const initialStatus = await service.getStatus(DEFAULT_UNIVERSE_ID, { ownerUid: 'u1' });
  assert.equal(initialStatus.decision, 'push_local');
  assert.equal(adapter.snapshotReads, 0);

  // Auto reconcile pushes initial snapshot
  const pushed = await service.reconcile(DEFAULT_UNIVERSE_ID, {
    direction: 'auto',
    ownerUid: 'u1',
  });
  assert.equal(pushed.action, 'push_local');
  assert.equal(pushed.lastSyncedRevision, savedV1.revision);

  // Up to date right after push
  const syncedStatus = await service.getStatus(DEFAULT_UNIVERSE_ID, { ownerUid: 'u1' });
  assert.equal(syncedStatus.decision, 'up_to_date');
  assert.equal(adapter.snapshotReads, 0);

  // Simulate divergence: local edits V2 (6 drafted, 3 validated) AND remote edits V2 (7 drafted, 4 validated)
  const localV2 = makeSampleState(6, 3, 'local-branch');
  repo.saveState(DEFAULT_UNIVERSE_ID, localV2, savedV1.revision);

  const remoteV2 = makeSampleState(7, 4, 'remote-branch');
  const remoteRaw = JSON.stringify(remoteV2, null, 2);
  await adapter.putRemoteSnapshot(
    {
      universeId: DEFAULT_UNIVERSE_ID,
      revision: stateRevision(remoteRaw),
      updatedAt: '2026-12-22T15:00:00.000Z',
      meta: extractSyncMeta(remoteV2, stateRevision(remoteRaw), 'remote'),
      state: remoteV2,
    },
    { ownerUid: 'u1' }
  );

  // Auto reconcile MUST block with 409 conflict instead of overwriting
  await assert.rejects(
    () => service.reconcile(DEFAULT_UNIVERSE_ID, { direction: 'auto', ownerUid: 'u1' }),
    (err: unknown) =>
      err instanceof CloudSyncConflictError &&
      err.status === 409 &&
      err.conflict === true &&
      err.local?.draftedChapters === 6 &&
      err.remote?.draftedChapters === 7
  );

  // Explicit forceDirection: 'pull' saves a recovery backup and pulls remote cleanly
  const pulled = await service.reconcile(DEFAULT_UNIVERSE_ID, {
    forceDirection: 'pull',
    ownerUid: 'u1',
  });
  assert.equal(pulled.action, 'pull_remote');
  assert.ok(pulled.backupPath && fs.existsSync(pulled.backupPath));
  const afterPull = repo.getState(DEFAULT_UNIVERSE_ID);
  assert.equal(afterPull?.state.books[1].chapters.length, 7);

  // Explicit forceDirection: 'push' updates remote with new local revision
  const localV3 = makeSampleState(8, 5, 'local-final');
  const savedV3 = repo.saveState(DEFAULT_UNIVERSE_ID, localV3, afterPull!.revision);
  const forcedPush = await service.reconcile(DEFAULT_UNIVERSE_ID, {
    forceDirection: 'push',
    ownerUid: 'u1',
  });
  assert.equal(forcedPush.action, 'push_local');
  assert.equal(forcedPush.lastSyncedRevision, savedV3.revision);
  const finalRemote = await adapter.getRemoteSnapshot(DEFAULT_UNIVERSE_ID, { ownerUid: 'u1' });
  assert.equal(finalRemote?.state.books[1].chapters.length, 8);
});

test('v1.1c FileCloudSyncAdapter stores L0/L1 meta separately from gzipped L2 state', async (t) => {
  const root = makeSandbox(t);
  const adapter = new FileCloudSyncAdapter(path.join(root, 'cloud'));
  const state = makeSampleState(4, 2, 'gzip-check');
  const raw = JSON.stringify(state, null, 2);
  const rev = stateRevision(raw);

  await adapter.putRemoteSnapshot(
    {
      universeId: DEFAULT_UNIVERSE_ID,
      revision: rev,
      updatedAt: '2026-12-22T15:10:00.000Z',
      meta: extractSyncMeta(state, rev, 'remote'),
      state,
    },
    { ownerUid: 'owner-1' }
  );

  const meta = await adapter.getRemoteMeta(DEFAULT_UNIVERSE_ID, { ownerUid: 'owner-1' });
  assert.equal(meta?.draftedChapters, 4);
  assert.equal(meta?.validatedChapters, 2);
  assert.equal(meta?.source, 'remote');

  const snap = await adapter.getRemoteSnapshot(DEFAULT_UNIVERSE_ID, { ownerUid: 'owner-1' });
  assert.equal(snap?.state.books[1].chapters.length, 4);
  assert.equal(
    fs.existsSync(path.join(root, 'cloud', 'owner-1', DEFAULT_UNIVERSE_ID, 'state.json.gz')),
    true
  );

  // Corrupted/mismatched revision metadata MUST fail integrity verification (502)
  const metaPath = path.join(root, 'cloud', 'owner-1', DEFAULT_UNIVERSE_ID, 'meta.json');
  const tamperedMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Record<string, unknown>;
  tamperedMeta.revision = '0'.repeat(64);
  fs.writeFileSync(metaPath, JSON.stringify(tamperedMeta, null, 2), 'utf-8');
  await assert.rejects(
    () => adapter.getRemoteSnapshot(DEFAULT_UNIVERSE_ID, { ownerUid: 'owner-1' }),
    (err: unknown) => err instanceof CloudSyncError && err.status === 502
  );

  // Invalid ownerUid MUST throw 400 instead of silently stripping characters
  await assert.rejects(
    () => adapter.getRemoteMeta(DEFAULT_UNIVERSE_ID, { ownerUid: '../evil' }),
    (err: unknown) => err instanceof CloudSyncError && err.status === 400
  );
  await assert.rejects(
    () => adapter.getRemoteMeta(DEFAULT_UNIVERSE_ID, { ownerUid: 'bad uid with spaces' }),
    (err: unknown) => err instanceof CloudSyncError && err.status === 400
  );
});

test('v1.1c getAuthMode throws on typos and never fails open', () => {
  assert.equal(getAuthMode({}), 'local');
  assert.equal(getAuthMode({ AUTH_MODE: '' }), 'local');
  assert.equal(getAuthMode({ AUTH_MODE: 'local' }), 'local');
  assert.equal(getAuthMode({ AUTH_MODE: 'REMOTE' }), 'remote');
  assert.throws(() => getAuthMode({ AUTH_MODE: 'remtoe' }));
  assert.throws(() => getAuthMode({ AUTH_MODE: 'off' }));
});

test('v1.1c Express HTTP blocks mixed-case /API/secret, /Api/universes, and double-slash bypasses with 401', async (t) => {
  const app = express();
  app.use(
    '/api',
    createRemoteAuthMiddleware({
      mode: 'remote',
      allowedEmails: 'autor@example.com',
      verifyIdToken: async (token) => {
        if (token === 'ok-token') {
          return { uid: 'uid-ok', email: 'autor@example.com', emailVerified: true };
        }
        throw new Error('invalid');
      },
    })
  );
  app.use(express.json({ limit: '1kb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.get('/api/secret', (_req, res) => res.json({ secret: true }));
  app.get('/api/universes', (_req, res) => res.json({ ok: true, universes: [] }));
  app.post('/api/sync/state', (_req, res) => res.json({ ok: true }));

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  t.after(() => {
    server.close();
  });

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);

  const secretUpper = await fetch(`${baseUrl}/API/secret`);
  assert.equal(secretUpper.status, 401);

  const universesMixed = await fetch(`${baseUrl}/Api/universes`);
  assert.equal(universesMixed.status, 401);

  const universesDoubleSlash = await fetch(`${baseUrl}/api//universes`);
  assert.equal(universesDoubleSlash.status, 401);

  // Oversized JSON body MUST be rejected with 401 before express.json parses it (not 413!)
  const oversized = await fetch(`${baseUrl}/api/sync/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pad: 'x'.repeat(4096) }),
  });
  assert.equal(oversized.status, 401);

  const authed = await fetch(`${baseUrl}/api/universes`, {
    headers: { Authorization: 'Bearer ok-token' },
  });
  assert.equal(authed.status, 200);
});

// ---------------------------------------------------------------------------
// 4. Firebase L2 Security Rules & .env.example
// ---------------------------------------------------------------------------
test('v1.1c firestore.rules and storage.rules contain zero permissive if true rules', () => {
  const cwd = process.cwd();
  const firestoreRules = fs.readFileSync(path.join(cwd, 'firestore.rules'), 'utf-8');
  const storageRules = fs.readFileSync(path.join(cwd, 'storage.rules'), 'utf-8');

  for (const [label, content] of [
    ['firestore.rules', firestoreRules],
    ['storage.rules', storageRules],
  ] as const) {
    assert.equal(/\bif\s+true\b/i.test(content), false, `${label} must never contain "if true"`);
    assert.match(content, /request\.auth\s*!=\s*null/);
    assert.match(content, /request\.auth\.token\.email_verified\s*==\s*true/);
    assert.match(content, /request\.auth\.uid\s*==\s*userId/);
    assert.match(content, /allow\s+read,\s*write:\s*if\s+false;/);
  }

  assert.match(firestoreRules, /resource\.data\.ownerUid/);
  assert.match(firestoreRules, /exists\(\/databases\/\$\(database\)\/documents\/allowed_users\/\$\(request\.auth\.token\.email\)\)/);
  assert.match(storageRules, /request\.resource\.size\s*<=\s*50\s*\*\s*1024\s*\*\s*1024/);
  assert.match(storageRules, /firestore\.exists\(\/databases\/\(default\)\/documents\/allowed_users\/\$\(request\.auth\.token\.email\)\)/);

  const envExample = fs.readFileSync(path.join(cwd, '.env.example'), 'utf-8');
  for (const key of [
    'AUTH_MODE',
    'ALLOWED_GOOGLE_EMAILS',
    'FIREBASE_PROJECT_ID',
    'FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_APP_ID',
  ]) {
    assert.match(envExample, new RegExp(`^${key}=`, 'm'), `.env.example must document ${key}`);
  }
});
