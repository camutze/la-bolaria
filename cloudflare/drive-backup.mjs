// Backup no Google Drive, na pasta "La Bolaria · Backups" (criada pelo site; o escopo drive.file só
// enxerga o que o site criou). No plano grátis o Worker tem 10 ms de CPU por requisição e 50 subrequisições,
// pouco para montar um ZIP com ~100 fotos, por isso o trabalho é dividido:
// - "Fazer backup agora" (painel): o NAVEGADOR monta o ZIP completo (o mesmo do "Exportar banco") e o envia
//   direto ao Drive. O Worker só abre a sessão de envio (`/backup/start`, sem entregar o token ao navegador)
//   e, no fim, confere o arquivo e apaga os antigos (`/backup/finish`).
// - Automático (Cron das 3h): sem ZIP. Nos dias escolhidos, envia os dados (`la-bolaria-dados-….json`, o
//   mesmo backup.json do ZIP); todo dia, copia para a subpasta "fotos" as fotos que ainda não estão lá
//   (no máximo DRIVE_PHOTOS_PER_RUN por vez; a chave de uma foto no R2 nunca muda de conteúdo).
// Ficam os DRIVE_BACKUP_KEEP mais recentes de cada tipo (ZIP e dados); os antigos vão para a lixeira do Drive.
// Restaurar um automático: baixar a pasta inteira no Drive (ele gera um ZIP) e importar no painel.
import { BackupArchiveError } from './backup-archive.mjs';
import { collectBackup } from './backup.mjs';
import {
  googleAccessToken, googleApi, GoogleApiError, googleIntegrationConfigured, googleStatus, hasScope,
  parseWeekdays, readGoogleConnection,
} from './google.mjs';
import { NO_STORE, readJson, responseJson } from './http.mjs';
import { brasiliaToday, weekdayOf } from './schedule.mjs';

export const DRIVE_BACKUP_KEEP = 2;
// Cada foto gasta 2 subrequisições (abrir o envio e enviar); o resto do backup, cerca de 10. Limite: 50.
export const DRIVE_PHOTOS_PER_RUN = 15;
const DRIVE_FOLDER_NAME = 'La Bolaria · Backups';
const DRIVE_PHOTO_FOLDER_NAME = 'fotos';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
// O ZIP é montado no navegador, que já recusa backups acima de 150 MB.
const MAX_DRIVE_ZIP_BYTES = 150 * 1024 * 1024;

/** Nome da foto no Drive: o fim da chave do R2 (`products/<id>.webp` → `<id>.webp`). */
export function drivePhotoName(key) {
  return String(key).split('/').pop();
}

function stampOf(now) {
  const { date, hour, minute } = brasiliaToday(now);
  return `${date}-${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
}

const zipBackupName = (now) => `la-bolaria-backup-${stampOf(now)}.zip`;
const dataBackupName = (now) => `la-bolaria-dados-${stampOf(now)}.json`;

export function requireDrive(env, connection) {
  if (!connection || !googleIntegrationConfigured(env)) throw new GoogleApiError('Conecte a conta Google antes.', 409);
  if (!hasScope(connection, 'drive')) {
    throw new GoogleApiError('A conexão não tem permissão para o Google Drive. Conecte de novo e marque o Drive.', 409);
  }
}

async function ensureFolder(env, accessToken, connection) {
  if (connection.drive_folder_id) {
    try {
      const folder = await googleApi(accessToken, `${DRIVE_FILES_URL}/${encodeURIComponent(connection.drive_folder_id)}?fields=id,trashed`);
      if (folder && !folder.trashed) return folder.id;
    } catch (error) {
      if (error.status !== 404) throw error; // pasta apagada: cria outra
    }
  }
  const folder = await googleApi(accessToken, `${DRIVE_FILES_URL}?fields=id`, {
    method: 'POST',
    json: { name: DRIVE_FOLDER_NAME, mimeType: FOLDER_MIME },
  });
  await env.DB.prepare('UPDATE google_connection SET drive_folder_id = ?, updated_at = ? WHERE id = 1')
    .bind(folder.id, Date.now()).run();
  connection.drive_folder_id = folder.id;
  return folder.id;
}

async function ensurePhotoFolder(accessToken, folderId) {
  const found = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
    q: `'${folderId}' in parents and name = '${DRIVE_PHOTO_FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id)',
    pageSize: '1',
  })}`);
  if (found?.files?.[0]?.id) return found.files[0].id;
  const folder = await googleApi(accessToken, `${DRIVE_FILES_URL}?fields=id`, {
    method: 'POST',
    json: { name: DRIVE_PHOTO_FOLDER_NAME, mimeType: FOLDER_MIME, parents: [folderId] },
  });
  return folder.id;
}

/**
 * Abre um envio "resumable" e devolve o endereço da sessão. Com `origin`, o Google libera o CORS desse
 * endereço para o navegador enviar o arquivo direto (o endereço da sessão já autoriza o envio, sem o token).
 */
async function startUpload(accessToken, { name, parents, mimeType, size, description, origin }) {
  const response = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(size),
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify({ name, parents, mimeType, ...(description ? { description } : {}) }),
  });
  const location = response.ok ? response.headers.get('Location') : null;
  if (!location) throw new GoogleApiError(`O Google Drive recusou o envio (${response.status}).`, response.status || 502);
  return location;
}

export async function uploadBytes(accessToken, metadata, bytes) {
  const location = await startUpload(accessToken, { ...metadata, size: bytes.byteLength });
  const upload = await fetch(location, { method: 'PUT', headers: { 'Content-Type': metadata.mimeType }, body: bytes });
  if (!upload.ok) throw new GoogleApiError(`O Google Drive não recebeu o arquivo (${upload.status}).`, upload.status);
  return upload.json();
}

/** Mantém os `keep` mais recentes do tipo `mimeType` (além de `keepId`); os outros vão para a lixeira. */
async function trashOlder(accessToken, folderId, mimeType, keepId) {
  const list = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
    q: `'${folderId}' in parents and trashed = false and mimeType = '${mimeType}'`,
    orderBy: 'createdTime desc',
    fields: 'files(id,name,createdTime)',
    pageSize: '50',
  })}`);
  const older = (list?.files || []).filter((item) => item.id !== keepId).slice(DRIVE_BACKUP_KEEP - 1);
  for (const item of older) {
    await googleApi(accessToken, `${DRIVE_FILES_URL}/${encodeURIComponent(item.id)}`, { method: 'PATCH', json: { trashed: true } });
  }
  return older.map((item) => item.name);
}

async function recordSuccess(env, now, name) {
  await env.DB.prepare(
    `UPDATE google_connection SET last_backup_at = ?, last_backup_name = ?, last_backup_error = NULL,
       last_backup_attempt_at = ?, updated_at = ? WHERE id = 1`,
  ).bind(now, name, now, Date.now()).run();
}

async function recordFailure(env, now, error) {
  await env.DB.prepare('UPDATE google_connection SET last_backup_error = ?, last_backup_attempt_at = ? WHERE id = 1')
    .bind(String(error?.message || error).slice(0, 300), now).run();
}

/** Copia para a subpasta "fotos" as fotos que ainda não estão lá, no máximo DRIVE_PHOTOS_PER_RUN. */
async function syncPhotos(env, accessToken, folderId, imageKeys) {
  if (!imageKeys.length) return { sent: 0, pending: 0 };
  const photoFolderId = await ensurePhotoFolder(accessToken, folderId);
  const existing = new Set();
  let pageToken = '';
  for (let page = 0; page < 3; page += 1) {
    const list = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
      q: `'${photoFolderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(name)',
      pageSize: '1000',
      ...(pageToken ? { pageToken } : {}),
    })}`);
    for (const file of list?.files || []) existing.add(file.name);
    pageToken = list?.nextPageToken || '';
    if (!pageToken) break;
  }
  const missing = imageKeys.filter((key) => !existing.has(drivePhotoName(key)));
  let sent = 0;
  for (const key of missing.slice(0, DRIVE_PHOTOS_PER_RUN)) {
    const object = await env.IMAGES.get(key);
    if (!object) continue; // foto sumiu do R2: o backup dos dados avisa ao restaurar
    // arrayBuffer só copia os bytes (sem compressão nem CRC em JS): custo de CPU desprezível.
    await uploadBytes(accessToken, {
      name: drivePhotoName(key),
      parents: [photoFolderId],
      mimeType: object.httpMetadata?.contentType || 'image/webp',
    }, new Uint8Array(await object.arrayBuffer()));
    sent += 1;
  }
  return { sent, pending: missing.length - sent };
}

/** Backup automático: os dados (JSON) e as fotos novas. Lança erro (e grava em last_backup_error) se falhar. */
export async function runDriveBackup(env, { now = Date.now() } = {}) {
  const connection = await readGoogleConnection(env);
  requireDrive(env, connection);
  try {
    const accessToken = await googleAccessToken(env, connection);
    const folderId = await ensureFolder(env, accessToken, connection);
    const { backupJson, imageKeys } = await collectBackup(env, { checkImages: false });
    const name = dataBackupName(now);
    const bytes = new TextEncoder().encode(backupJson);
    const file = await uploadBytes(accessToken, {
      name,
      parents: [folderId],
      mimeType: 'application/json',
      description: 'Backup automático dos dados do site La Bolaria. As fotos ficam na pasta "fotos". Para restaurar, baixe a pasta inteira e importe o ZIP em Lojas e backup.',
    }, bytes);
    const trashed = await trashOlder(accessToken, folderId, 'application/json', file.id);
    const photos = await syncPhotos(env, accessToken, folderId, imageKeys);
    await recordSuccess(env, now, name);
    return { name, size: bytes.byteLength, trashed, folderId, photosSent: photos.sent, photosPending: photos.pending };
  } catch (error) {
    await recordFailure(env, now, error);
    throw error;
  }
}

/** Só as fotos novas (nos dias sem backup dos dados). Falhas ficam no log, sem aviso no painel. */
async function runPhotoSync(env, connection) {
  const accessToken = await googleAccessToken(env, connection);
  const folderId = await ensureFolder(env, accessToken, connection);
  const { imageKeys } = await collectBackup(env, { checkImages: false });
  return syncPhotos(env, accessToken, folderId, imageKeys);
}

/** Cron (todo dia): nos dias escolhidos, os dados e as fotos; nos outros, só as fotos que faltam. */
export async function runScheduledBackup(env, scheduledTime = Date.now()) {
  if (!googleIntegrationConfigured(env)) return { skipped: 'not-configured' };
  const connection = await readGoogleConnection(env);
  if (!connection) return { skipped: 'not-connected' };
  if (!hasScope(connection, 'drive') || connection.token_error) return { skipped: 'no-drive' };
  const today = brasiliaToday(scheduledTime).date;
  const backupDay = parseWeekdays(connection.drive_weekdays).includes(weekdayOf(today));
  const doneToday = connection.last_backup_at && brasiliaToday(connection.last_backup_at).date === today;
  try {
    if (backupDay && !doneToday) return await runDriveBackup(env, { now: scheduledTime });
    if (!parseWeekdays(connection.drive_weekdays).length) return { skipped: 'off' };
    return { skipped: backupDay ? 'already-done' : 'not-today', photos: await runPhotoSync(env, connection) };
  } catch (error) {
    console.error('Scheduled Drive backup failed', error);
    return { error: error.message };
  }
}

export function googleErrorResponse(error, origin) {
  // 401 e 403 do Google viram 502: o painel não pode achar que a sessão dele caiu.
  const status = error.status >= 400 && error.status < 600 && ![401, 403].includes(error.status) ? error.status : 502;
  return responseJson({ error: error.message }, status, origin);
}

export async function handleDriveBackupAdmin(request, env, url, origin) {
  // 1. O painel avisa o tamanho do ZIP que montou; o Worker abre o envio e devolve o endereço da sessão.
  if (url.pathname === '/api/admin/google/backup/start' && request.method === 'POST') {
    const body = await readJson(request);
    const size = Number(body?.size);
    if (!Number.isInteger(size) || size <= 0) return responseJson({ error: 'Tamanho do backup inválido.' }, 400, origin);
    if (size > MAX_DRIVE_ZIP_BYTES) return responseJson({ error: 'O backup passou de 150 MB.' }, 413, origin);
    const now = Date.now();
    const connection = await readGoogleConnection(env);
    try {
      requireDrive(env, connection);
      const accessToken = await googleAccessToken(env, connection);
      const folderId = await ensureFolder(env, accessToken, connection);
      const name = zipBackupName(now);
      const uploadUrl = await startUpload(accessToken, {
        name,
        parents: [folderId],
        mimeType: 'application/zip',
        size,
        description: 'Backup do site La Bolaria (dados e fotos). Restaure em Lojas e backup > Importar backup.',
        origin: origin || url.origin,
      });
      return responseJson({ uploadUrl, name }, 200, origin, NO_STORE);
    } catch (error) {
      if (!(error instanceof GoogleApiError)) throw error;
      if (connection) await recordFailure(env, now, error);
      return googleErrorResponse(error, origin);
    }
  }

  // 2. Depois do envio: confere que o arquivo está na pasta, apaga os ZIPs antigos e registra o backup.
  if (url.pathname === '/api/admin/google/backup/finish' && request.method === 'POST') {
    const body = await readJson(request);
    const fileId = typeof body?.fileId === 'string' && /^[\w-]{10,200}$/.test(body.fileId) ? body.fileId : '';
    const failure = typeof body?.error === 'string' ? body.error.slice(0, 200) : '';
    const now = Date.now();
    const connection = await readGoogleConnection(env);
    try {
      requireDrive(env, connection);
      if (failure) {
        await recordFailure(env, now, `O envio do navegador falhou: ${failure}`);
        return responseJson({ status: googleStatus(env, await readGoogleConnection(env)) }, 200, origin, NO_STORE);
      }
      if (!fileId) return responseJson({ error: 'Arquivo do backup inválido.' }, 400, origin);
      const accessToken = await googleAccessToken(env, connection);
      const folderId = await ensureFolder(env, accessToken, connection);
      const file = await googleApi(accessToken, `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?fields=id,name,size,parents,trashed,mimeType`);
      if (!file || file.trashed || !(file.parents || []).includes(folderId) || file.mimeType !== 'application/zip') {
        return responseJson({ error: 'O arquivo enviado não está na pasta de backups.' }, 409, origin);
      }
      const trashed = await trashOlder(accessToken, folderId, 'application/zip', file.id);
      await recordSuccess(env, now, file.name);
      return responseJson({
        name: file.name, size: Number(file.size) || 0, trashed, status: googleStatus(env, await readGoogleConnection(env)),
      }, 200, origin, NO_STORE);
    } catch (error) {
      if (!(error instanceof GoogleApiError || error instanceof BackupArchiveError)) throw error;
      if (connection) await recordFailure(env, now, error);
      return googleErrorResponse(error, origin);
    }
  }
  return null;
}
