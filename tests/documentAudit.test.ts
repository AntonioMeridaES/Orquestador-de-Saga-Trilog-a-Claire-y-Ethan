import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Document, Packer, Paragraph } from 'docx';
import { jsPDF } from 'jspdf';
import { auditDocuments, exportedBody, flatText, manuscriptBody } from '../server/documentAudit';

const header = ['FASE 2', 'CAPÍTULO 01 · POV EXCLUSIVO: CLAIRE', 'Prueba',
  '20 palabras (~1 págs. editoriales) · Borrador'];
async function writeWord(directory: string, text: string) {
  const doc = new Document({ sections: [{ children: [...header, text].map(line => new Paragraph(line)) }] });
  await fs.writeFile(path.join(directory, 'libro-1-capitulo-01-es.docx'), await Packer.toBuffer(doc));
}
test('reads actual Word/PDF bytes, catches changed prose, missing files and corrupt documents', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'saga-document-audit-'));
  try {
    const directory = path.join(root, 'libros', 'libro-1', 'capitulos');
    await fs.mkdir(directory, { recursive: true });
    const text = 'Claire llega a Boston. Ethan espera hasta las nueve.';
    await writeWord(directory, text);
    const pdf = new jsPDF();
    pdf.text([...header, text], 20, 20);
    await fs.writeFile(path.join(directory, 'libro-1-capitulo-01-es.pdf'), Buffer.from(pdf.output('arraybuffer')));
    const input = { bookNumber: 1, upToChapter: 1, chapters: [{ number: 1, title: 'Prueba', pov: 'Claire', text }] };
    const result = await auditDocuments(root, input);
    assert.equal(result.passed, true);
    assert.equal(result.tokensUsed, 0); assert.equal(result.apiCalls, 0);
    assert.equal(result.chapters[0].reviewText, text);
    assert.equal(result.chapters[0].files[1].pages, 1);
    const hash = result.chapters[0].files[0].sha256;
    await writeWord(directory, text.replace('nueve', 'diez'));
    const changed = await auditDocuments(root, input);
    assert.equal(changed.passed, false);
    assert.notEqual(changed.chapters[0].files[0].sha256, hash);
    assert.equal(changed.chapters[0].reviewText, undefined);
    assert.match(changed.chapters[0].files[0].message, /nueve.*diez/);
    const missing = await auditDocuments(root, { ...input, upToChapter: 2 });
    assert.deepEqual(missing.chapters[1].files.map(file => file.status), ['missing', 'missing']);
    await fs.writeFile(path.join(directory, 'libro-1-capitulo-01-es.pdf'), 'PDF roto');
    const broken = await auditDocuments(root, input);
    assert.equal(broken.chapters[0].files[1].status, 'error');
    await assert.rejects(auditDocuments(root, { ...input, bookNumber: -1 }), /inválidos/);
    await assert.rejects(auditDocuments(root, { ...input, chapters: [...input.chapters, ...input.chapters] }), /inválidos/);
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('saga-document-audit-'));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('removes export furniture, preserves accents and meaningful punctuation, refuses unknown layouts', () => {
  const exportText = `${header.join('\n')}\nHace diecinueve años.\nPágina 1 de 2\nLibro 1 · Cap. 01: Prueba\nPOV Claire · Edición ES\nNo había vuelto.\nPágina 2 de 2`;
  assert.equal(flatText(exportedBody(exportText)), 'Hace diecinueve años. No había vuelto.');
  assert.equal(flatText(manuscriptBody('# Capítulo 1\n\nHace *diecinueve* años.')), 'Hace diecinueve años.');
  assert.notEqual(flatText('El volvió.'), flatText('Él volvió.'));
  assert.notEqual(flatText('Sí, Ethan.'), flatText('Sí Ethan.'));
  assert.throws(() => exportedBody('Documento sin cabecera conocida'), /cabecera/);
});
