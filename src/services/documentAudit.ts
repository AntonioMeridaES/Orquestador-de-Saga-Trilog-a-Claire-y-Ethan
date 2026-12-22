import { apiFetch } from './remoteAuth';

export interface AuditedDocument {
  name: string;
  format: 'docx' | 'pdf';
  status: 'match' | 'missing' | 'different' | 'error';
  bytes?: number;
  modifiedAt?: string;
  sha256?: string;
  pages?: number;
  words?: number;
  message: string;
}
export interface DocumentAudit {
  bookNumber: number;
  through: number;
  directory: string;
  checkedAt: string;
  passed: boolean;
  tokensUsed: 0;
  apiCalls: 0;
  chapters: Array<{
    number: number;
    files: AuditedDocument[];
    issues: string[];
    /** Only returned when both documents match the current manuscript. */
    reviewText?: string;
  }>;
  extraDocuments: string[];
  scope: string;
}

export async function auditBookDocuments(book: { bookNumber: number; chapters: Array<{
  number: number; title: string; pov: string; versions: { ES?: { text: string } };
}> }, through: number, signal?: AbortSignal): Promise<DocumentAudit> {
  const response = await apiFetch('/api/review/documents', { method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      bookNumber: book.bookNumber, upToChapter: through,
      chapters: book.chapters.filter(c => c.number <= through).map(c => ({
        number: c.number, title: c.title, pov: c.pov, text: c.versions.ES?.text || '',
      })),
    }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'No se pudieron leer los Word y PDF.');
  return data;
}
