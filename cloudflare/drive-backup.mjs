// Backup automático no Google Drive: o mesmo ZIP do "Baixar backup" do painel, enviado para a pasta
// "La Bolaria · Backups" (criada pelo site; o escopo drive.file só enxerga o que o site criou).
// Guarda os DRIVE_BACKUP_KEEP mais recentes; os antigos vão para a lixeira do Drive (30 dias para recuperar).
// Roda no Cron do wrangler.toml (todo dia de madrugada) só nos dias da semana escolhidos no painel.
import { BackupArchiveError, createBackupZipStream } from './backup-archive.mjs';
import { collectBackup } from './backup.mjs';
import {
  googleAccessToken, googleApi, GoogleApiError, googleIntegrationConfigured, googleStatus, hasScope,
  parseWeekdays, readGoogleConnection,
} from './google.mjs';
import { NO_STORE, responseJson } from './http.mjs';
import { brasiliaToday, weekdayOf } from './schedule.mjs';

export const DRIVE_BACKUP_KEEP = 2;
const DRIVE_FOLDER_NAME = 'La Bolaria · Backups';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
// O ZIP fica na memória do Worker (128 MB) antes de subir: acima disto, use o download manual.
const MAX_DRIVE_BACKUP_BYTES = 90 * 1024 * 1024;

async function streamToBytes(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new BackupArchiveError('O backup passou de 90 MB e não cabe no envio automático. Use "Baixar backup" no painel.', 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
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
    json: { name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
  });
  await env.DB.prepare('UPDATE google_connection SET drive_folder_id = ?, updated_at = ? WHERE id = 1')
    .bind(folder.id, Date.now()).run();
  return folder.id;
}

function backupFileName(now) {
  const { date, hour, minute } = brasiliaToday(now);
  return `la-bolaria-backup-${date}-${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}.zip`;
}

/** Envia um backup agora. Lança erro (e grava em last_backup_error) se algo falhar. */
export async function runDriveBackup(env, { now = Date.now() } = {}) {
  const connection = await readGoogleConnection(env);
  if (!connection || !googleIntegrationConfigured(env)) throw new GoogleApiError('Conecte a conta Google antes.', 409);
  try {
    if (!hasScope(connection, 'drive')) {
      throw new GoogleApiError('A conexão não tem permissão para o Google Drive. Conecte de novo e marque o Drive.', 409);
    }
    const accessToken = await googleAccessToken(env, connection);
    const folderId = await ensureFolder(env, accessToken, connection);
    const { backupJson, imageKeys } = await collectBackup(env);
    const bytes = await streamToBytes(createBackupZipStream(backupJson, imageKeys, env.IMAGES), MAX_DRIVE_BACKUP_BYTES);
    const name = backupFileName(now);

    // Upload "resumable": abre a sessão e envia o arquivo inteiro num PUT.
    const session = await fetch(`${DRIVE_UPLOAD_URL}?uploadType=resumable&fields=id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/zip',
        'X-Upload-Content-Length': String(bytes.byteLength),
      },
      body: JSON.stringify({
        name,
        parents: [folderId],
        mimeType: 'application/zip',
        description: 'Backup automático do site La Bolaria (dados e fotos). Restaure em Lojas e backup > Importar backup.',
      }),
    });
    const location = session.ok ? session.headers.get('Location') : null;
    if (!location) throw new GoogleApiError(`O Google Drive recusou o envio (${session.status}).`, session.status || 502);
    const upload = await fetch(location, { method: 'PUT', headers: { 'Content-Type': 'application/zip' }, body: bytes });
    if (!upload.ok) throw new GoogleApiError(`O Google Drive não recebeu o arquivo (${upload.status}).`, upload.status);
    const file = await upload.json();

    // Mantém só os mais recentes; os outros vão para a lixeira do Drive.
    const list = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and mimeType = 'application/zip'`,
      orderBy: 'createdTime desc',
      fields: 'files(id,name,createdTime)',
      pageSize: '50',
    })}`);
    const older = (list?.files || []).filter((item) => item.id !== file.id).slice(DRIVE_BACKUP_KEEP - 1);
    for (const item of older) {
      await googleApi(accessToken, `${DRIVE_FILES_URL}/${encodeURIComponent(item.id)}`, { method: 'PATCH', json: { trashed: true } });
    }

    await env.DB.prepare(
      `UPDATE google_connection SET last_backup_at = ?, last_backup_name = ?, last_backup_error = NULL,
         last_backup_attempt_at = ?, updated_at = ? WHERE id = 1`,
    ).bind(now, name, now, Date.now()).run();
    return { name, size: bytes.byteLength, trashed: older.map((item) => item.name), folderId };
  } catch (error) {
    await env.DB.prepare('UPDATE google_connection SET last_backup_error = ?, last_backup_attempt_at = ? WHERE id = 1')
      .bind(String(error?.message || error).slice(0, 300), now).run();
    throw error;
  }
}

/** Cron: faz o backup se hoje (Brasília) é um dos dias escolhidos e ainda não houve backup hoje. */
export async function runScheduledBackup(env, scheduledTime = Date.now()) {
  if (!googleIntegrationConfigured(env)) return { skipped: 'not-configured' };
  const connection = await readGoogleConnection(env);
  if (!connection) return { skipped: 'not-connected' };
  const today = brasiliaToday(scheduledTime).date;
  if (!parseWeekdays(connection.drive_weekdays).includes(weekdayOf(today))) return { skipped: 'not-today' };
  if (connection.last_backup_at && brasiliaToday(connection.last_backup_at).date === today) return { skipped: 'already-done' };
  try {
    return await runDriveBackup(env, { now: scheduledTime });
  } catch (error) {
    console.error('Scheduled Drive backup failed', error);
    return { error: error.message };
  }
}

export async function handleDriveBackupAdmin(request, env, url, origin) {
  if (url.pathname === '/api/admin/google/backup' && request.method === 'POST') {
    try {
      const result = await runDriveBackup(env);
      return responseJson({ ...result, status: googleStatus(env, await readGoogleConnection(env)) }, 201, origin, NO_STORE);
    } catch (error) {
      if (error instanceof GoogleApiError || error instanceof BackupArchiveError) {
        const status = error.status >= 400 && error.status < 600 && ![401, 403].includes(error.status) ? error.status : 502;
        return responseJson({ error: error.message }, status, origin);
      }
      throw error;
    }
  }
  return null;
}
