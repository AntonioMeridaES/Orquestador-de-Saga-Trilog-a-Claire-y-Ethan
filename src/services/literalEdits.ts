import type { LiteralReplacement } from '../types/saga';

const FORMAT_HELP = 'Para una corrección local usa: Sustituye «texto exacto» por «texto nuevo». Mantén el resto exactamente igual. Separa las peticiones narrativas de las sustituciones literales.';

/** Applied literal requests remain archived, but must not be sent again as pending work. */
export function isAlreadyAppliedLiteralFeedback(feedback: string, manuscript: string): boolean {
  try {
    const edits = parseLiteralFeedback(feedback);
    return Boolean(edits?.length && edits.every(edit => edit.from !== edit.to &&
      !manuscript.includes(edit.from) && (!edit.to || manuscript.includes(edit.to))));
  } catch { return false; } // Never discard mixed or unrecognized editorial instructions.
}

/** Only explicit replacement commands and known preservation clauses are interpreted locally.
 * Unrecognized extra prose is rejected, never silently ignored or applied partially.
 */
export function parseLiteralFeedback(feedback: string): LiteralReplacement[] | null {
  const quoted = '(?:«[^»\\r\\n]*»|“[^”\\r\\n]*”|"[^"\\r\\n]*")';
  const command = new RegExp(`\\b(?:sustituye|cambia|reemplaza)\\s+(?:(?:únicamente|solamente|solo|sólo)\\s+)?(${quoted})\\s+por\\s+(${quoted})`, 'giu');
  const edits: LiteralReplacement[] = [];
  let rest = feedback.replace(command, (_all, from: string, to: string) => {
    edits.push({ from: from.slice(1, -1), to: to.slice(1, -1) });
    return '';
  });
  if (!edits.length) {
    if (/\b(?:sustituye|cambia|reemplaza)\s+(?:(?:únicamente|solamente|solo|sólo)\s+)?[«“"]/iu.test(feedback)) throw new Error(FORMAT_HELP);
    return null;
  }
  // Deliberately narrow: do not infer other edits from an unrestricted natural-language request.
  rest = rest.replace(/\b(?:mantén|manten|conserva)\s+(?:todo\s+)?(?:el\s+)?(?:resto(?:\s+del\s+(?:texto|capítulo(?:\s+\d+)?))?|texto(?:\s+actual)?|capítulo(?:\s+\d+)?)\s+(?:exactamente\s+)?(?:igual|intacto|sin\s+cambios)(?:,\s*palabra\s+por\s+palabra)?(?:,\s*salvo\s+(?:este|estos|el|los)\s+cambios?\s+puntual(?:es)?)?/giu, '');
  rest = rest.replace(/\bno\s+(?:modifiques|cambies|reescribas)\s+nada\s+más/giu, '');
  rest = rest.replace(/\bno modifiques ninguna otra palabra, diálogo, escena, puntuación ni formato/giu, '');
  rest = rest.replace(/\b(?:mantén|manten|conserva) todo lo demás (?:exactamente )?(?:igual|intacto|sin cambios)/giu, '');
  rest = rest.replace(/\bpor favor\b|\bsin cambiar nada más/giu, '');
  rest = rest.replace(/\by\b/giu, '').replace(/[\s\d.,;:()\-–—]+/gu, '');
  if (rest) throw new Error(`El feedback mezcla sustituciones con instrucciones que no se pueden interpretar de forma exacta. ${FORMAT_HELP}`);
  if (edits.length > 12) throw new Error('Aplica como máximo doce sustituciones literales por operación.');
  return edits;
}

/** All edits are located on the ORIGINAL text, so replacements cannot cascade into one another.
 * A missing/repeated/overlapping source rejects the whole operation before any mutation or API call.
 */
export function applyLiteralReplacements(original: string, edits: LiteralReplacement[]) {
  if (!original || !Array.isArray(edits) || !edits.length || edits.length > 12) throw new Error('Faltan el borrador o las sustituciones literales.');
  const spans: Array<{ start: number; end: number; to: string }> = [];
  let alreadyApplied = 0;
  const sources = new Set<string>();
  for (const edit of edits) {
    if (!edit || typeof edit.from !== 'string' || typeof edit.to !== 'string' || !edit.from || edit.from.length > 2000 || edit.to.length > 2000) {
      throw new Error('Cada sustitución necesita un origen no vacío y fragmentos de hasta 2.000 caracteres.');
    }
    if (sources.has(edit.from)) throw new Error('Hay instrucciones duplicadas o contradictorias para el mismo fragmento.');
    sources.add(edit.from);
    const first = original.indexOf(edit.from);
    if (first < 0) {
      throw new Error(`No se encuentra de forma inequívoca el fragmento «${edit.from}». No se ha modificado el capítulo ni llamado al escritor.`);
    }
    if (original.indexOf(edit.from, first + 1) >= 0) throw new Error(`El fragmento «${edit.from}» aparece varias veces. Incluye una frase más larga para identificar una sola aparición.`);
    if (edit.from === edit.to) { alreadyApplied++; continue; }
    spans.push({ start: first, end: first + edit.from.length, to: edit.to });
  }
  spans.sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++) {
    if (spans[i].start < spans[i - 1].end) throw new Error('Las sustituciones se solapan. Sepáralas antes de continuar.');
  }
  let text = original;
  for (const span of [...spans].reverse()) text = text.slice(0, span.start) + span.to + text.slice(span.end);
  if (!text.trim()) throw new Error('La corrección dejaría el capítulo vacío.');
  return { text, applied: spans.length, alreadyApplied, verified: true as const };
}

export function verifyLiteralChange(original: string, corrected: string, edits: LiteralReplacement[]) {
  const expected = applyLiteralReplacements(original, edits);
  if (expected.text !== corrected) throw new Error('La comprobación de integridad detectó cambios fuera de las sustituciones autorizadas. Se detiene la revisión.');
  return expected;
}
