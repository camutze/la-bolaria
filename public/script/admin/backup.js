// Painel · backup: exportar e restaurar o ZIP do banco e das imagens.
// O ZIP é montado e aberto aqui no navegador (fflate): no plano grátis, o Worker tem só 10 ms de CPU por
// requisição, pouco para um ZIP com ~100 fotos. O Worker só entrega os dados e guarda cada foto.
// Formato do ZIP (o mesmo de antes): backup.json primeiro e as fotos em images/<chave no R2>.
// A importação também aceita a pasta do Google Drive baixada como ZIP (backup automático): o
// la-bolaria-dados-….json mais recente e as fotos da subpasta "fotos", achadas pelo nome do arquivo.

const BACKUP_FETCH_CONCURRENCY = 6;
const MAX_BACKUP_ZIP_BYTES = 150 * 1024 * 1024;
const MAX_BACKUP_JSON_FILE_BYTES = 20 * 1024 * 1024;

/** Roda `task` para cada item, no máximo `limit` de cada vez, avisando o progresso. */
async function runLimited(items, limit, task, onProgress = () => {}) {
  const results = new Array(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index], index);
      done += 1;
      onProgress(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Foto do R2 pelo endereço público /media (com cache), como bytes. */
async function fetchBackupImage(key) {
  const response = await fetch(adminUrl(`/media/${encodeURIComponent(key.slice('products/'.length))}`));
  if (!response.ok) throw new Error(`A foto ${key} não foi encontrada (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

function backupZipFiles(backup, images) {
  const files = { 'backup.json': [new TextEncoder().encode(JSON.stringify(backup)), { level: 6 }] };
  for (const [key, bytes] of images) files[`images/${key}`] = [bytes, { level: 0 }]; // WebP já é comprimido
  return files;
}

/** Monta o ZIP completo (dados e fotos) aqui no navegador. Usado pelo "Exportar banco" e pelo backup no Drive. */
async function buildBackupZip() {
  if (!globalThis.fflate?.zipSync) throw new Error('O gerador de ZIP não carregou. Recarregue a página.');
  showFeedback('Preparando o backup…');
  const { backup, imageKeys } = await adminRequest('/api/admin/backup/data');
  const images = await runLimited(imageKeys, BACKUP_FETCH_CONCURRENCY, async (key) => [key, await fetchBackupImage(key)],
    (done, total) => showFeedback(`Baixando as fotos: ${done} de ${total}.`));
  return { zip: fflate.zipSync(backupZipFiles(backup, images)), images };
}

async function exportBackup() {
  const { zip, images } = await buildBackupZip();
  downloadBinaryFile(`la-bolaria-backup-${new Date().toISOString().slice(0, 10)}.zip`, zip, 'application/zip');
  showFeedback(`Backup baixado: dados e ${images.length} fotos (${(zip.byteLength / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB).`);
}

/** Abre o ZIP: { backup, images: Map(chave → bytes) }. Confere se cada foto dos produtos está no arquivo. */
function readBackupZipFile(bytes) {
  let files;
  try {
    files = fflate.unzipSync(bytes);
  } catch {
    throw new Error('Não foi possível abrir o ZIP. Confira se é um backup baixado pelo painel.');
  }
  const baseName = (path) => path.split('/').pop();
  // Pasta do Drive baixada como ZIP: o arquivo de dados mais recente (o nome tem a data e a hora).
  const dataPath = files['backup.json'] ? 'backup.json' : Object.keys(files)
    .filter((path) => /^la-bolaria-dados-.*\.json$/.test(baseName(path)))
    .sort((a, b) => baseName(a).localeCompare(baseName(b)))
    .pop();
  if (!dataPath) throw new Error('O ZIP não tem o backup.json nem um la-bolaria-dados-….json: não é um backup do painel.');
  let backup;
  try {
    backup = JSON.parse(new TextDecoder().decode(files[dataPath]));
  } catch {
    throw new Error(`O ${baseName(dataPath)} do ZIP não contém JSON válido.`);
  }
  const byName = new Map();
  for (const [path, bytes] of Object.entries(files)) {
    if (/\.(webp|jpg|png)$/.test(path) && bytes?.byteLength) byName.set(baseName(path), bytes);
  }
  const images = new Map();
  for (const key of new Set((backup?.tables?.products || []).map((product) => product.image_key).filter(Boolean))) {
    const image = files[`images/${key}`] || byName.get(baseName(key));
    if (!image?.byteLength) throw new Error(`O ZIP não tem a foto ${key}. Use um backup completo.`);
    images.set(key, image);
  }
  return { backup, images };
}

/** Envia as fotos (cada uma numa requisição) e depois os dados. Se falhar, apaga as fotos enviadas. */
async function restoreBackup(backup, images) {
  const uploaded = [];
  try {
    const entries = await runLimited([...images], BACKUP_FETCH_CONCURRENCY, async ([key, bytes]) => {
      const extension = /\.(webp|jpg|png)$/.exec(key)?.[1];
      if (!extension) throw new Error(`A foto ${key} tem um formato não aceito.`);
      const { key: storedKey } = await adminRequest(`/api/admin/backup/import/image?ext=${extension}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
      });
      uploaded.push(storedKey);
      return [key, storedKey];
    }, (done, total) => showFeedback(`Enviando as fotos: ${done} de ${total}.`));
    showFeedback('Restaurando os dados…');
    return await adminRequest('/api/admin/backup/import/apply', {
      method: 'POST',
      body: JSON.stringify({ backup, images: Object.fromEntries(entries) }),
    });
  } catch (error) {
    if (uploaded.length) {
      await adminRequest('/api/admin/backup/import/discard', { method: 'POST', body: JSON.stringify({ keys: uploaded }) })
        .catch((cleanupError) => console.error('Não foi possível apagar as fotos enviadas.', cleanupError));
    }
    throw error;
  }
}

async function importBackup(event) {
  event.preventDefault();
  if (adminState.importingBackup) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector?.('button[type="submit"], button:not([type])');
  const file = form.elements.namedItem('backup').files[0];
  if (!file) throw new Error('Selecione um arquivo ZIP ou JSON de backup.');
  if (!file.size) throw new Error('O arquivo selecionado está vazio.');
  // Confere o teto máximo (150 MB) antes de alocar o arquivo inteiro em memória (I31).
  if (file.size > MAX_BACKUP_ZIP_BYTES) {
    throw new Error('O arquivo ZIP excede o limite permitido.');
  }
  adminState.importingBackup = true;
  if (submitButton) submitButton.disabled = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
    if (file.size > (isZip ? MAX_BACKUP_ZIP_BYTES : MAX_BACKUP_JSON_FILE_BYTES)) {
      throw new Error(`O arquivo ${isZip ? 'ZIP' : 'JSON'} excede o limite permitido.`);
    }

    let backup;
    let images = new Map();
    if (isZip) {
      if (!globalThis.fflate?.unzipSync) throw new Error('O leitor de ZIP não carregou. Recarregue a página.');
      ({ backup, images } = readBackupZipFile(bytes));
    } else {
      try {
        backup = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        throw new Error('O arquivo selecionado não contém JSON válido.');
      }
    }
    const message = isZip
      ? `A importação substituirá os dados atuais, inclusive pedidos, e restaurará ${images.size} foto(s) do ZIP. Deseja continuar?`
      : 'A importação substituirá lojas, links, categorias, produtos e pedidos atuais. Deseja continuar?';
    if (!(await askConfirm(message, { title: 'Importar backup', okLabel: 'Importar e substituir', danger: true }))) return;

    const result = await restoreBackup(backup, images);
    form.reset();
    await refreshMenu();
    showFeedback(`Backup importado: ${result.imported.units} lojas, ${result.imported.categories} categorias, ${result.imported.products} produtos e ${result.imported.images || 0} fotos.`);
  } finally {
    adminState.importingBackup = false;
    if (submitButton) submitButton.disabled = false;
  }
}
