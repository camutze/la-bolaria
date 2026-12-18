// Fechamento de caixa no Google Drive: além do download, o painel envia a mesma planilha (.xlsx) para
//   Fechamento caixa / <ano> / <mês> / fechamento_caixa_[<loja>_]<dia>_<hora><minuto>.xlsx
// (com o endereço da loja quando o fechamento é de uma loja só; o automático das 3h sempre é),
// com a data do fechamento em Brasília. As pastas são criadas pelo site na primeira vez (o escopo drive.file
// só enxerga o que o site criou; uma pasta feita à mão com o mesmo nome não é usada). A planilha é pequena,
// então o próprio Worker a recebe e a envia, sem sessão para o navegador como no backup.
import {
  DRIVE_FILES_URL, FOLDER_MIME, googleErrorResponse, requireDrive, uploadBytes,
} from './drive-backup.mjs';
import { googleAccessToken, googleApi, GoogleApiError, readGoogleConnection } from './google.mjs';
import { NO_STORE, readLimitedBody, responseJson } from './http.mjs';
import { brasiliaToday } from './schedule.mjs';

const CLOSING_ROOT_FOLDER = 'Fechamento caixa';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_CLOSING_BYTES = 5 * 1024 * 1024;
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Pastas e nome (sem extensão) do fechamento, na data de Brasília; `slug` = loja (fechamento de uma loja só). */
export function closingDrivePath(closedAt, slug = '') {
  const { date, hour, minute } = brasiliaToday(closedAt);
  const [year, month, day] = date.split('-');
  return {
    year,
    month: `${month} - ${MONTHS[Number(month) - 1]}`,
    baseName: `fechamento_caixa_${slug ? `${slug}_` : ''}${day}_${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`,
  };
}

/** `<base>.xlsx`, ou `<base>_2.xlsx`, `<base>_3.xlsx`… se o nome já existir na pasta. */
export function uniqueClosingName(existingNames, baseName) {
  const taken = new Set(existingNames);
  let name = `${baseName}.xlsx`;
  for (let copy = 2; taken.has(name); copy += 1) name = `${baseName}_${copy}.xlsx`;
  return name;
}

const quoted = (value) => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** Acha (entre o que o site criou) ou cria a pasta `name` dentro de `parentId` (`root` = raiz do Drive). */
export async function ensureChildFolder(accessToken, parentId, name) {
  const list = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
    q: `'${quoted(parentId)}' in parents and name = '${quoted(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    orderBy: 'createdTime',
    fields: 'files(id,name)',
    pageSize: '1',
  })}`);
  if (list?.files?.[0]?.id) return list.files[0].id;
  const folder = await googleApi(accessToken, `${DRIVE_FILES_URL}?fields=id`, {
    method: 'POST',
    json: { name, mimeType: FOLDER_MIME, parents: [parentId] },
  });
  return folder.id;
}

/** Envia a planilha; `{ saved: false }` quando o Google (ou a permissão do Drive) não está conectado. */
export async function saveClosingToDrive(env, { closedAt, bytes, slug = '' }) {
  const connection = await readGoogleConnection(env);
  try {
    requireDrive(env, connection);
  } catch {
    return { saved: false };
  }
  const accessToken = await googleAccessToken(env, connection);
  const { year, month, baseName } = closingDrivePath(closedAt, slug);
  const rootId = await ensureChildFolder(accessToken, 'root', CLOSING_ROOT_FOLDER);
  const yearId = await ensureChildFolder(accessToken, rootId, year);
  const monthId = await ensureChildFolder(accessToken, yearId, month);
  const existing = await googleApi(accessToken, `${DRIVE_FILES_URL}?${new URLSearchParams({
    // A pasta do mês tem poucas dezenas de arquivos; o `name contains` do Drive separa palavras
    // de um jeito imprevisível com "_", então a comparação é feita aqui.
    q: `'${quoted(monthId)}' in parents and trashed = false`,
    fields: 'files(name)',
    pageSize: '1000',
  })}`);
  const name = uniqueClosingName((existing?.files || []).map((file) => file.name), baseName);
  await uploadBytes(accessToken, {
    name,
    parents: [monthId],
    mimeType: XLSX_MIME,
    description: 'Planilha do fechamento de caixa do site La Bolaria.',
  }, bytes);
  return { saved: true, name, path: [CLOSING_ROOT_FOLDER, year, month].join(' › ') };
}

/** Endereço (slug) da loja para o nome do arquivo; vazio se a loja não existir. */
async function unitSlug(env, unitId) {
  if (!unitId) return '';
  const unit = await env.DB.prepare('SELECT slug FROM units WHERE id = ?').bind(unitId).first();
  return typeof unit?.slug === 'string' && /^[a-z0-9-]{1,60}$/.test(unit.slug) ? unit.slug : '';
}

/**
 * POST /api/admin/orders/close/drive?closedAt=<ms>[&unitId=<loja>]: corpo = a planilha (.xlsx) que o
 * painel acabou de baixar. Caixa: sempre a própria loja; Super Admin: a loja escolhida ou todas.
 */
export async function handleClosingDriveAdmin(request, env, url, origin, cashierUnitId = '') {
  if (url.pathname !== '/api/admin/orders/close/drive' || request.method !== 'POST') return null;
  const closedAt = Number(url.searchParams.get('closedAt'));
  if (!Number.isSafeInteger(closedAt) || closedAt <= 0) return responseJson({ error: 'Fechamento inválido.' }, 400, origin);
  if (cashierUnitId) {
    const closing = await env.DB.prepare(
      "SELECT 1 FROM orders WHERE closed_at = ? AND unit_id = ? AND status IN ('approved', 'rejected', 'cancelled') LIMIT 1",
    ).bind(closedAt, cashierUnitId).first();
    if (!closing) return responseJson({ error: 'O Caixa só pode enviar fechamentos da própria loja.' }, 403, origin);
  }
  const result = await readLimitedBody(request, MAX_CLOSING_BYTES);
  if (result.error) return responseJson({ error: 'A planilha do fechamento passa de 5 MB ou está vazia.' }, 413, origin);
  const { bytes } = result;
  // .xlsx é um ZIP: começa com "PK\x03\x04".
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    return responseJson({ error: 'A planilha do fechamento é inválida.' }, 400, origin);
  }
  const slug = await unitSlug(env, cashierUnitId || url.searchParams.get('unitId') || '');
  try {
    return responseJson(await saveClosingToDrive(env, { closedAt, bytes, slug }), 200, origin, NO_STORE);
  } catch (error) {
    if (!(error instanceof GoogleApiError)) throw error;
    return googleErrorResponse(error, origin);
  }
}
