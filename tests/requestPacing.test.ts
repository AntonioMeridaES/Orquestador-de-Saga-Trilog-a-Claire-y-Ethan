import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestGate, FREE_API_PAUSE_SECONDS } from '../src/services/requestPacing';

test('concurrent requests are spaced by 65 seconds without real sleeping', async () => {
  let time = 0;
  const starts: number[] = [];
  const gate = createRequestGate(FREE_API_PAUSE_SECONDS * 1000, () => time, async ms => {
    await new Promise<void>(resolve => setImmediate(resolve));
    time += ms;
  });
  await Promise.all([1, 2, 3].map(async () => { await gate(); starts.push(time); }));
  assert.deepEqual(starts, [0, 65000, 130000]);
});

test('cancelled requests do not reserve a slot or block the next request', async () => {
  let time = 0;
  const gate = createRequestGate(65000, () => time, async ms => { time += ms; });
  await gate();
  const abort = new AbortController(); abort.abort();
  await assert.rejects(gate(abort.signal));
  await gate();
  assert.equal(time, 65000);
});
