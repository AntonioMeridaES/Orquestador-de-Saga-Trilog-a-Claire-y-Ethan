import { createHash } from 'node:crypto';

export const stateRevision = (raw: string) => createHash('sha256').update(raw).digest('hex');
export function canSaveRevision(current: string | null, base: unknown): boolean {
  return current === null ? base === null : typeof base === 'string' && base === current;
}
