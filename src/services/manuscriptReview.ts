import type { AuditReport } from '../types/saga';

/** Fail closed: a missing diagnosis or malformed score can never certify a manuscript. */
export function normalizeManuscriptReview(raw: unknown): AuditReport {
  if (!raw || typeof raw !== 'object') throw new Error('Dictamen vacío.');
  const value = raw as Record<string, unknown>;
  if (!Number.isInteger(value.score) || Number(value.score) < 1 || Number(value.score) > 10 ||
      typeof value.diagnosis !== 'string' || !value.diagnosis.trim() ||
      !Array.isArray(value.corrections) || value.corrections.some(c => typeof c !== 'string' || !c.trim())) {
    throw new Error('Dictamen incompleto: no se puede certificar el capítulo.');
  }
  const corrections = [...new Set(value.corrections as string[])];
  const score = corrections.length && value.score === 10 ? 9 : Number(value.score);
  return {
    score, passed: score === 10 && corrections.length === 0,
    diagnosis: value.diagnosis, corrections, auditedAt: new Date().toISOString(),
  };
}
