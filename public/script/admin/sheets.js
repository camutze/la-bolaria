// Painel · planilhas: download de arquivos gerados no navegador (.xlsx e o ZIP do backup).
// O motor .xlsx (buildXlsx, closingWorkbookSheets, salesWorkbookSheets) fica em script/xlsx.mjs (I20),
// módulo compartilhado com o Worker; em pages/admin.html ele é carregado como <script type="module">
// e põe essas funções no `window`. Sem dependência de DOM fora do download: os testes rodam em `vm`.

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** O módulo das planilhas carregou? (é carregado depois dos scripts clássicos). */
function requireXlsxEngine() {
  if (typeof globalThis.buildXlsx !== 'function') throw new Error('O gerador de planilhas não carregou. Recarregue a página.');
}

function downloadBinaryFile(filename, bytes, type = XLSX_MIME) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
