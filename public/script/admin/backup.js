// Painel · backup: exportar e restaurar o ZIP do banco e das imagens.
async function exportBackup() {
  const response = await fetch(adminUrl('/api/admin/backup/export'), {
    headers: { Authorization: `Bearer ${adminState.token}` },
  });
  if (!response.ok) {
    let data = {};
    try {
      data = await response.json();
    } catch {
      throw new Error(`Não foi possível exportar o backup (${response.status}).`);
    }
    if (response.status === 401) {
      localStorage.removeItem('labolaria-admin-token');
      adminState.token = '';
      setAuthenticated(false);
    }
    throw new Error(data.error || `Não foi possível exportar o backup (${response.status}).`);
  }
  const file = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = file;
  link.download = `la-bolaria-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(file), 1000);
  showFeedback('Backup ZIP do banco e das fotos exportado.');
}

async function uploadBackupZip(file) {
  const upload = await adminRequest('/api/admin/backup/import/start', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const uploadId = upload.uploadId;
  if (typeof uploadId !== 'string' || !/^[a-f0-9-]{36}$/i.test(uploadId)) {
    throw new Error('O servidor retornou um identificador de envio inválido.');
  }
  try {
    if (!Number.isSafeInteger(upload.chunkBytes) || upload.chunkBytes <= 0) {
      throw new Error('O servidor retornou um tamanho de parte inválido.');
    }
    const chunks = Math.ceil(file.size / upload.chunkBytes);
    for (let index = 0; index < chunks; index += 1) {
      const start = index * upload.chunkBytes;
      const part = file.slice(start, Math.min(start + upload.chunkBytes, file.size));
      await adminRequest(`/api/admin/backup/import/chunk/${encodeURIComponent(uploadId)}/${index}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: part,
      });
      showFeedback(`Enviando backup: ${Math.round(((index + 1) / chunks) * 100)}%.`);
    }
    return await adminRequest('/api/admin/backup/import/complete', {
      method: 'POST',
      body: JSON.stringify({ uploadId, size: file.size, chunks }),
    });
  } catch (error) {
    try {
      await adminRequest(`/api/admin/backup/import/cancel/${encodeURIComponent(uploadId)}`, { method: 'DELETE' });
    } catch (cleanupError) {
      console.error('Não foi possível cancelar o envio incompleto do backup.', cleanupError);
      throw new Error(`${error.message} Também não foi possível limpar as partes temporárias do backup.`);
    }
    throw error;
  }
}

async function importBackup(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const file = form.elements.namedItem('backup').files[0];
  if (!file) throw new Error('Selecione um arquivo ZIP ou JSON de backup.');
  if (!file.size) throw new Error('O arquivo selecionado está vazio.');
  const isZip = /\.zip$/i.test(file.name) || /zip/i.test(file.type);
  if (file.size > (isZip ? 150 : 20) * 1024 * 1024) {
    throw new Error(`O arquivo ${isZip ? 'ZIP' : 'JSON'} excede o limite permitido.`);
  }

  let result;
  if (isZip) {
    if (!window.confirm('A importação substituirá os dados atuais, inclusive pedidos, e restaurará as fotos incluídas no ZIP. Deseja continuar?')) return;
    result = await uploadBackupZip(file);
  } else {
    const content = await file.text();
    try {
      JSON.parse(content);
    } catch {
      throw new Error('O arquivo selecionado não contém JSON válido.');
    }
    if (!window.confirm('A importação substituirá lojas, links, categorias, produtos e pedidos atuais. Deseja continuar?')) return;
    result = await adminRequest('/api/admin/backup/import', { method: 'POST', body: content });
  }

  form.reset();
  await refreshMenu();
  showFeedback(`Backup importado: ${result.imported.units} lojas, ${result.imported.categories} categorias, ${result.imported.products} produtos e ${result.imported.images || 0} fotos.`);
}
