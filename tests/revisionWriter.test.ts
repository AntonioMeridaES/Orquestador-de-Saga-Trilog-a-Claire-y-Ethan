import assert from 'node:assert/strict';
import test from 'node:test';
import { writeWithRevisionFallback, PRIMARY_WRITER, REVISION_WRITER, RevisionFallbackFailure } from '../server/revisionWriter';
import { isProviderUnavailable } from '../src/services/apiRetryPolicy';

const unavailable = (error: unknown) => error instanceof Error && error.message.includes('503');

test('successful primary writer has no alternative call or extra quota check', async () => {
  const calls: string[] = [];
  const result = await writeWithRevisionFallback({ hasDraft: true, isUnavailable: unavailable,
    checkReviewQuota: () => { assert.fail('No hace falta alternativa'); },
    generate: async model => { calls.push(model); return { text: 'Correcto' }; },
  });
  assert.deepEqual(calls, [PRIMARY_WRITER]); assert.equal(result.fallbackUsed, false);
});

test('same-model preference disables fallback for corrections as well as new chapters', async () => {
  for (const hasDraft of [false, true]) {
    const calls: string[] = [];
    await assert.rejects(writeWithRevisionFallback({ hasDraft, allowFallback: false, allowNewChapterFallback: true,
      isUnavailable: unavailable, checkReviewQuota: () => { assert.fail('No alternativa'); },
      generate: async model => { calls.push(model); throw new Error('503 UNAVAILABLE'); },
    }), /503/);
    assert.deepEqual(calls, [PRIMARY_WRITER]);
  }
});

test('503 during correction uses one Lite writer and checks room for the fresh reviews first', async () => {
  const events: string[] = [];
  const result = await writeWithRevisionFallback({ hasDraft: true, isUnavailable: unavailable,
    checkReviewQuota: () => { events.push('quota-for-correction-and-2-reviews'); },
    generate: async model => { events.push(model); if (model === PRIMARY_WRITER) throw new Error('503 UNAVAILABLE'); return { text: 'Corregido' }; },
  });
  assert.deepEqual(events, [PRIMARY_WRITER, 'quota-for-correction-and-2-reviews', REVISION_WRITER]);
  assert.equal(result.model, REVISION_WRITER); assert.equal(result.fallbackUsed, true);
});

test('new chapters explicitly enabled use one alternative after 503 with room for both reviewers', async () => {
  const events: string[] = [];
  const result = await writeWithRevisionFallback({ hasDraft: false, allowNewChapterFallback: true, isUnavailable: unavailable,
    checkReviewQuota: () => { events.push('quota-for-writer-and-2-reviews'); },
    generate: async model => { events.push(model); if (model === PRIMARY_WRITER) throw new Error('503 UNAVAILABLE'); return { text: 'Capítulo nuevo' }; },
  });
  assert.deepEqual(events, [PRIMARY_WRITER, 'quota-for-writer-and-2-reviews', REVISION_WRITER]);
  assert.equal(result.fallbackUsed, true); assert.equal(result.model, REVISION_WRITER);
});

test('new-chapter fallback refuses quota or credential errors and insufficient reviewer quota', async () => {
  for (const message of ['429 RPD', '403 PERMISSION_DENIED']) {
    const calls: string[] = [];
    await assert.rejects(writeWithRevisionFallback({ hasDraft: false, allowNewChapterFallback: true, isUnavailable: unavailable,
      checkReviewQuota: () => { assert.fail('No alternativa'); },
      generate: async model => { calls.push(model); throw new Error(message); },
    }));
    assert.deepEqual(calls, [PRIMARY_WRITER]);
  }
  const calls: string[] = [];
  await assert.rejects(writeWithRevisionFallback({ hasDraft: false, allowNewChapterFallback: true, isUnavailable: unavailable,
    checkReviewQuota: () => { throw new Error('429: faltan tres llamadas'); },
    generate: async model => { calls.push(model); throw new Error('503 UNAVAILABLE'); },
  }), /faltan tres llamadas/);
  assert.deepEqual(calls, [PRIMARY_WRITER]);
});

test('no alternative for new chapters without opt-in, exhausted quota, bad credentials or invalid requests', async () => {
  for (const [hasDraft, message] of [[false, '503 UNAVAILABLE'], [true, '429 RPD'], [true, '403 PERMISSION_DENIED'], [true, '400 INVALID']] as const) {
    const calls: string[] = [];
    await assert.rejects(writeWithRevisionFallback({ hasDraft, isUnavailable: unavailable,
      checkReviewQuota: () => { assert.fail('No debe consumir la cuota alternativa'); },
      generate: async model => { calls.push(model); throw new Error(message); },
    }));
    assert.deepEqual(calls, [PRIMARY_WRITER]);
  }
});

test('insufficient reviewer quota and cancellation stop before spending the alternative request', async () => {
  let calls = 0;
  await assert.rejects(writeWithRevisionFallback({ hasDraft: true, isUnavailable: unavailable,
    checkReviewQuota: () => { throw new Error('429 RPD: no hay 3 llamadas'); },
    generate: async () => { calls++; throw new Error('503'); },
  }), /429/);
  assert.equal(calls, 1);
  const abort = new AbortController(); calls = 0;
  await assert.rejects(writeWithRevisionFallback({ hasDraft: true, signal: abort.signal, isUnavailable: unavailable,
    checkReviewQuota: () => { assert.fail('Cancelado'); },
    generate: async () => { calls++; abort.abort(); throw new Error('503'); },
  }));
  assert.equal(calls, 1);
});

test('two saturated writers cannot make the client replay both attempts', async () => {
  const calls: string[] = [];
  await assert.rejects(writeWithRevisionFallback({ hasDraft: true, isUnavailable: unavailable,
    checkReviewQuota: () => {}, generate: async model => { calls.push(model); throw new Error('503 UNAVAILABLE'); },
  }), error => {
    assert.ok(error instanceof RevisionFallbackFailure);
    assert.equal(error.suppressServiceRetry, true);
    assert.equal(isProviderUnavailable(503, { retryable503: false, error: error.message }), false);
    return true;
  });
  assert.deepEqual(calls, [PRIMARY_WRITER, REVISION_WRITER]);
});
