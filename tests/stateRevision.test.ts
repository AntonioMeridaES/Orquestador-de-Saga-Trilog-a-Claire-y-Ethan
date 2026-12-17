import assert from 'node:assert/strict';
import test from 'node:test';
import { stateRevision, canSaveRevision } from '../server/stateRevision';
import { downloadCloudBackupFile, uploadCloudBackupFile, shouldLoadCloudOverLocal } from '../src/services/googleDriveSync';
import type { SagaState } from '../src/types/saga';

test('an old page cannot replace newer chapters or directives, even with a newer client timestamp', () => {
  const initial = stateRevision('{"notes":"antiguas"}');
  const current = stateRevision('{"notes":"nuevas","chapter8":"guardado"}');
  assert.equal(canSaveRevision(current, initial), false);
  assert.equal(canSaveRevision(current, undefined), false);
  assert.equal(canSaveRevision(current, current), true);
  assert.equal(canSaveRevision(null, null), true);
  const cached = { books: { 1: { chapters: [{ number: 8, versions: { ES: { text: 'cached' } } }] } } } as unknown as SagaState;
  const project = { books: {} } as SagaState;
  assert.equal(shouldLoadCloudOverLocal(cached, project).loadCloud, true);
});

test('client serializes checkpoints and stops all saves after a conflict until explicit reload', async () => {
  const oldFetch = globalThis.fetch;
  let revision = 'v1', conflict = false; const bases: unknown[] = [];
  const state = { lastSavedAt: '2026-12-05' } as SagaState;
  globalThis.fetch = async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ ok: true, state, revision }));
    const body = JSON.parse(String(init.body)); bases.push(body.baseRevision);
    if (conflict) return new Response(JSON.stringify({ error: 'Conflicto de guardado' }), { status: 409 });
    assert.equal(body.baseRevision, revision);
    revision = `v${Number(revision.slice(1)) + 1}`;
    return new Response(JSON.stringify({ ok: true, revision }));
  };
  try {
    await downloadCloudBackupFile('', '');
    await Promise.all([uploadCloudBackupFile('', state), uploadCloudBackupFile('', state)]);
    assert.deepEqual(bases, ['v1', 'v2']);
    conflict = true;
    await assert.rejects(uploadCloudBackupFile('', state), /Conflicto/);
    await assert.rejects(uploadCloudBackupFile('', state), /bloqueado/);
    assert.equal(bases.length, 3);
    conflict = false; await downloadCloudBackupFile('', ''); await uploadCloudBackupFile('', state);
    assert.equal(bases.length, 4);
  } finally { globalThis.fetch = oldFetch; }
});
