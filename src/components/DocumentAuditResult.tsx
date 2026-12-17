import type { DocumentAudit } from '../services/documentAudit';

export function DocumentAuditResult({ report }: { report: DocumentAudit }) {
  return <div className="space-y-3 border-t border-[#605035] pt-3">
    <p className={report.passed ? 'text-[#86EFAC]' : 'text-[#F4B4BE]'}>
      Última comprobación de archivos 1–{report.through}: {report.passed ? 'Texto y cabeceras coinciden' : 'Comprobación incompleta o con diferencias'} · 0 tokens
    </p>
    <p className="break-all">Carpeta leída: {report.directory}<br />Comprobado: {new Date(report.checkedAt).toLocaleString('es-ES')}</p>
    <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead><tr><th className="p-2">Archivo leído</th><th className="p-2">Resultado</th><th className="p-2">Contenido</th></tr></thead>
      <tbody>{report.chapters.flatMap(ch => ch.files.map(file => <tr key={file.name} className="border-t border-[#403726] align-top">
        <td className="p-2 break-all">{file.name}<br /><span className="text-[#AFA48E]">{file.bytes !== undefined ? `${file.bytes.toLocaleString('es-ES')} bytes` : 'Sin lectura'}
          {file.modifiedAt ? ` · ${new Date(file.modifiedAt).toLocaleString('es-ES')}` : ''}</span>
          {file.sha256 && <details><summary className="cursor-pointer">Huella SHA-256</summary><span className="break-all">{file.sha256}</span></details>}
        </td>
        <td className={`p-2 ${file.status === 'match' ? 'text-[#86EFAC]' : 'text-[#F4B4BE]'}`}>
          {({ match: 'Coincide', missing: 'Falta', different: 'Diferente', error: 'Error de lectura' })[file.status]}
          <p className="mt-1 text-[#CBC6BA]">{file.message}</p>
        </td>
        <td className="p-2">{file.words !== undefined ? `${file.words} palabras` : '—'}{file.pages ? ` · ${file.pages} páginas` : ''}</td>
      </tr>))}</tbody>
    </table></div>
    {report.extraDocuments.length > 0 && <p className="text-[#F4B4BE]">Otros documentos sin revisar: {report.extraDocuments.join(', ')}.</p>}
    {!report.passed && <p>Exporta o actualiza los archivos indicados en esta carpeta antes de revisar el conjunto con IA. La comprobación no ha modificado capítulos.</p>}
    <p className="text-[#AFA48E]">{report.scope}</p>
  </div>;
}
