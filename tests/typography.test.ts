import assert from 'node:assert/strict';
import test from 'node:test';
import { isSceneBreak, normalizeEditorialTypography, parseInlineFormattedRuns } from '../src/utils/typography';
import { manuscriptBody } from '../server/documentAudit';

test('scene cuts have the same plain-text representation in Word and PDF', () => {
  const raw = 'Primera escena.\n\n***\n\nSegunda *escena*.\n\n***\n\nFin.';
  const pdf = normalizeEditorialTypography(raw);
  const word = raw.split('\n').filter(Boolean).map(line =>
    parseInlineFormattedRuns(line).map(run => run.text).join('')).join('\n\n');
  assert.equal(pdf, word);
  assert.equal(pdf.split('\n').filter(isSceneBreak).length, 2);
  assert.deepEqual(parseInlineFormattedRuns('***'), [{ text: '* * *' }]);
  assert.equal(normalizeEditorialTypography(pdf), pdf);
  assert.equal(manuscriptBody(raw), pdf);
  assert.equal(isSceneBreak('*texto en cursiva*'), false);
  assert.equal(normalizeEditorialTypography('—Dijo *sí* y **volvió**.'), '—Dijo sí y volvió.');
});
