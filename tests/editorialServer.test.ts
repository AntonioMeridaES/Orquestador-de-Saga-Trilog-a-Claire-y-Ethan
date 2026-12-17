import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import test from 'node:test';

test('HTTP server reports missing credentials and refuses fake certification without calling a model', async () => {
  const reservation = createServer();
  await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const address = reservation.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>(resolve => reservation.close(() => resolve()));
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(), windowsHide: true,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', GEMINI_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('El servidor de prueba no arrancó.')), 8000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Servidor terminado: ${code}`)); });
      child.stdout.on('data', data => {
        if (String(data).includes('escuchando')) { clearTimeout(timer); resolve(); }
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.apiKeyConfigured, false);
    assert.ok(!JSON.stringify(health).includes('GEMINI_API_KEY='));
    const post = (url: string, body: unknown) => fetch(`${base}${url}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const before = await (await fetch(`${base}/api/quota`)).json();
    assert.deepEqual(before.models.map((m: any) => [m.rpm, m.tpm, m.rpd]), [[5, 250000, 20], [15, 250000, 500]]);
    const group = await post('/api/review/consistency', { bookNumber: 1, upToChapter: 6,
      chapters: Array.from({ length: 6 }, (_, i) => ({ number: i + 1, text: `Texto actual del capítulo ${i + 1}.` })) });
    const local = await group.json();
    assert.equal(local.tokensUsed, 0); assert.equal(local.apiCalls, 0);
    assert.deepEqual(local.checkedChapters, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(local.missingChapters, []);
    const after = await (await fetch(`${base}/api/quota`)).json();
    assert.deepEqual(after.models.map((m: any) => m.requestsToday), before.models.map((m: any) => m.requestsToday));
    const documents = await (await post('/api/review/documents', { bookNumber: 1, upToChapter: 6,
      chapters: Array.from({ length: 6 }, (_, i) => ({ number: i + 1, text: 'Texto de prueba distinto.' })) })).json();
    assert.equal(documents.passed, false);
    assert.equal(documents.tokensUsed, 0);
    assert.equal(documents.apiCalls, 0);
    assert.equal(documents.chapters.length, 6);
    assert.equal(documents.chapters[5].files.length, 2);
    assert.equal((await post('/api/review/documents', { bookNumber: '../secret', upToChapter: 1, chapters: [] })).status, 400);
    const capacity = await (await post('/api/quota/check', { plan: { 'gemini-4-hydrogen': 21 } })).json();
    assert.equal(capacity.allowed, false);
    const missing = await (await post('/api/review/consistency', { bookNumber: 1, upToChapter: 2,
      chapters: [{ number: 1, text: 'Primer capítulo.' }] })).json();
    assert.deepEqual(missing.missingChapters, [2]);
    assert.equal((await post('/api/agents/review-manuscript', { reviewer: 'invalid' })).status, 400);
    assert.equal((await post('/api/agents/global-continuity', {})).status, 400);
    const global = await post('/api/agents/global-continuity', {
      canon: { bible: 'Canon', bookNumber: 1, outline: [] }, from: 1, through: 1,
      previousLedger: '', previousIssues: [], boundaryText: '', chapters: [{ number: 1, text: 'Texto', feedback: '' }],
    });
    assert.equal(global.status, 503);
    assert.equal((await global.json()).report, undefined);
    const badDocuments = await post('/api/agents/global-continuity', {
      canon: { bible: 'Canon', bookNumber: 1, outline: [] }, from: 1, through: 1,
      previousLedger: '', previousIssues: [], boundaryText: '', chapters: [{ number: 1, text: 'Texto', feedback: '' }],
      documentSource: { chapters: [{ number: 1, text: 'Exportación que no coincide.' }] },
    });
    assert.equal(badDocuments.status, 409);
    assert.equal((await badDocuments.json()).documentAudit.passed, false);
    const tampered = await post('/api/agents/review-manuscript', {
      bible: 'Canon', reviewer: '2A', chapterText: 'Texto reescrito sin permiso.', continuityContext: '',
      literalVerification: { originalText: 'Hace doce años.', replacements: [{ from: 'doce', to: 'diecinueve' }] },
    });
    assert.equal(tampered.status, 400);
    assert.match((await tampered.json()).error, /integridad/);
    const exact = await post('/api/agents/review-manuscript', {
      bible: 'Canon', reviewer: '2A', chapterText: 'Hace diecinueve años.', continuityContext: '',
      literalVerification: { originalText: 'Hace doce años.', replacements: [{ from: 'doce', to: 'diecinueve' }] },
    });
    assert.equal(exact.status, 503); // Integrity passed, but credentials are absent: never certify locally.
    const result = await post('/api/agents/review-manuscript', {
      bible: 'Canon', reviewer: '2A', chapterText: 'Un texto', continuityContext: '',
    });
    assert.equal(result.status, 503);
    assert.equal((await result.json()).report, undefined);
    const critic = await post('/api/agents/critic-qa', { chapterText: 'Texto '.repeat(2500) });
    assert.equal(critic.status, 503);
    assert.equal((await critic.json()).score, undefined);
  } finally {
    child.kill();
  }
});
