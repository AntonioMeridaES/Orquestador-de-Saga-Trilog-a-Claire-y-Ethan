export type UniverseId = string;

export const DEFAULT_UNIVERSE_ID: UniverseId = 'claire-y-ethan';
export const UNIVERSE_ID_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])$/;
const WINDOWS_RESERVED_ID_REGEX = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export interface UniverseIndexEntry {
  id: UniverseId;
  name: string;
  subtitle: string;
  bookCount: number;
  createdAt: string;
  updatedAt: string;
  revision: string | null;
}

export interface UniverseIndex {
  defaultUniverseId: UniverseId;
  universes: UniverseIndexEntry[];
  updatedAt: string;
}

export interface CreateUniverseDto {
  id?: string;
  name: string;
  subtitle?: string;
  bible?: string;
  bookTitles?: string[];
}

export function isValidUniverseId(value: unknown): value is UniverseId {
  return (
    typeof value === 'string' &&
    UNIVERSE_ID_REGEX.test(value) &&
    !WINDOWS_RESERVED_ID_REGEX.test(value)
  );
}

export function slugifyUniverseName(name: string): string {
  return name
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
}
