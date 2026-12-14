// Formato ZIP do backup (fflate): monta o arquivo com backup.json e as imagens, e lê de volta com limites de tamanho.
import { Unzip, UnzipInflate, UnzipPassThrough, Zip, ZipDeflate, ZipPassThrough } from 'fflate';

export const MAX_BACKUP_ARCHIVE_BYTES = 150 * 1024 * 1024;
const MAX_BACKUP_JSON_BYTES = 20 * 1024 * 1024;
const MAX_BACKUP_IMAGE_BYTES = 5 * 1024 * 1024;

export class BackupArchiveError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BackupArchiveError';
    this.status = status;
  }
}

export function createBackupZipStream(backupJson, imageKeys, imageBucket) {
  return new ReadableStream({
    start(controller) {
      let stopped = false;
      let archiveBytes = 0;
      const fail = (error) => {
        if (stopped) return;
        stopped = true;
        controller.error(error);
      };
      const zip = new Zip((error, chunk, final) => {
        if (stopped) return;
        if (error) {
          fail(error);
          return;
        }
        archiveBytes += chunk.byteLength;
        if (archiveBytes > MAX_BACKUP_ARCHIVE_BYTES) {
          fail(new BackupArchiveError('O arquivo ZIP excede o limite de 150 MB.', 413));
          return;
        }
        if (chunk.byteLength) controller.enqueue(chunk);
        if (final) {
          stopped = true;
          controller.close();
        }
      });

      void (async () => {
        const jsonFile = new ZipDeflate('backup.json', { level: 6 });
        zip.add(jsonFile);
        jsonFile.push(new TextEncoder().encode(backupJson), true);

        for (const imageKey of imageKeys) {
          if (stopped) return;
          const object = await imageBucket.get(imageKey);
          if (!object?.body) throw new Error(`A imagem ${imageKey} não foi encontrada no R2.`);
          const file = new ZipPassThrough(`images/${imageKey}`);
          zip.add(file);
          const reader = object.body.getReader();
          while (true) {
            const { value, done } = await reader.read();
            if (done || stopped) break;
            for (let offset = 0; offset < value.byteLength; offset += 64 * 1024) {
              file.push(value.subarray(offset, Math.min(offset + 64 * 1024, value.byteLength)));
            }
          }
          if (stopped) {
            await reader.cancel();
            return;
          }
          file.push(new Uint8Array(0), true);
        }
        zip.end();
      })().catch(fail);
    },
  });
}

function concatenate(chunks, size) {
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function imageContentType(imageKey) {
  if (imageKey.endsWith('.webp')) return 'image/webp';
  if (imageKey.endsWith('.png')) return 'image/png';
  return 'image/jpeg';
}

async function removeStagedImages(imageBucket, keys) {
  const results = await Promise.allSettled(keys.map((key) => imageBucket.delete(key)));
  const failed = results.filter((result) => result.status === 'rejected').length;
  if (failed) console.error('Unable to remove temporary backup images from R2', failed);
}

export async function readBackupZip(body, declaredBytes, imageBucket, validateBackup) {
  if (declaredBytes > MAX_BACKUP_ARCHIVE_BYTES) {
    throw new BackupArchiveError('O arquivo ZIP excede o limite de 150 MB.', 413);
  }
  if (!body) throw new BackupArchiveError('O arquivo ZIP está vazio.');

  const stagedImages = new Map();
  let backup = null;
  let expectedImages = new Set();
  let hasSeenEntry = false;
  let compressedBytes = 0;
  let uncompressedBytes = 0;
  let pendingWrites = Promise.resolve();
  let storageError = null;
  let processingError = null;
  const fail = (error) => {
    if (!processingError) {
      processingError = error instanceof BackupArchiveError
        ? error
        : new BackupArchiveError('O arquivo ZIP está inválido.');
    }
  };
  const unzip = new Unzip((file) => {
    if (processingError) return;
    try {
      if (file.name === 'backup.json') {
        if (hasSeenEntry) throw new BackupArchiveError('backup.json precisa ser o primeiro arquivo do ZIP.');
        hasSeenEntry = true;
        const chunks = [];
        let size = 0;
        file.ondata = (error, chunk, final) => {
          if (error) {
            fail(error);
            return;
          }
          size += chunk.byteLength;
          uncompressedBytes += chunk.byteLength;
          if (size > MAX_BACKUP_JSON_BYTES || uncompressedBytes > MAX_BACKUP_ARCHIVE_BYTES) {
            fail(new BackupArchiveError('Os dados do backup excedem o limite permitido.', 413));
            return;
          }
          chunks.push(chunk);
          if (final) {
            try {
              backup = JSON.parse(new TextDecoder().decode(concatenate(chunks, size)));
              const validationError = validateBackup(backup);
              if (validationError) {
                fail(new BackupArchiveError(validationError));
                return;
              }
              expectedImages = new Set(backup.tables.products
                .map((product) => product.image_key)
                .filter((key) => typeof key === 'string' && key));
            } catch (caught) {
              fail(caught instanceof BackupArchiveError ? caught : new BackupArchiveError('backup.json não contém JSON válido.'));
            }
          }
        };
        file.start();
        return;
      }

      if (!backup || !file.name.startsWith('images/')) {
        throw new BackupArchiveError('O ZIP precisa começar com backup.json e conter apenas as fotos dele.');
      }
      const imageKey = file.name.slice('images/'.length);
      if (!/^products\/[a-f0-9-]+\.(jpg|png|webp)$/.test(imageKey)
        || !expectedImages.has(imageKey) || stagedImages.has(imageKey)) {
        throw new BackupArchiveError('O ZIP contém uma foto inesperada ou duplicada.');
      }

      hasSeenEntry = true;
      const chunks = [];
      let size = 0;
      file.ondata = (error, chunk, final) => {
        if (error) {
          fail(error);
          return;
        }
        size += chunk.byteLength;
        uncompressedBytes += chunk.byteLength;
        if (size > MAX_BACKUP_IMAGE_BYTES || uncompressedBytes > MAX_BACKUP_ARCHIVE_BYTES) {
          fail(new BackupArchiveError('Uma foto ou os dados extraídos excedem o limite permitido.', 413));
          return;
        }
        chunks.push(chunk);
        if (final) {
          if (size === 0) {
            fail(new BackupArchiveError('O ZIP contém uma foto vazia.'));
            return;
          }
          const extension = imageKey.split('.').pop();
          const storedKey = `products/${crypto.randomUUID()}.${extension}`;
          stagedImages.set(imageKey, storedKey);
          const image = concatenate(chunks, size);
          pendingWrites = pendingWrites.then(() => imageBucket.put(storedKey, image, {
            httpMetadata: {
              contentType: imageContentType(imageKey),
              cacheControl: 'public, max-age=31536000, immutable',
            },
          })).catch((error) => {
            storageError = error;
            throw error;
          });
        }
      };
      file.start();
    } catch (error) {
      fail(error);
    }
  });
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);

  try {
    const reader = body.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      compressedBytes += value.byteLength;
      if (compressedBytes > MAX_BACKUP_ARCHIVE_BYTES) {
        throw new BackupArchiveError('O arquivo ZIP excede o limite de 150 MB.', 413);
      }
      for (let offset = 0; offset < value.byteLength; offset += 16 * 1024) {
        try {
          unzip.push(value.subarray(offset, Math.min(offset + 16 * 1024, value.byteLength)));
        } catch {
          throw new BackupArchiveError('O arquivo ZIP está inválido.');
        }
        if (processingError) throw processingError;
        await pendingWrites;
      }
    }
    try {
      unzip.push(new Uint8Array(0), true);
    } catch {
      throw new BackupArchiveError('O arquivo ZIP está inválido.');
    }
    await pendingWrites;
    if (processingError) throw processingError;
    if (!backup) throw new BackupArchiveError('O ZIP não contém backup.json válido.');
    const missingImage = [...expectedImages].find((key) => !stagedImages.has(key));
    if (missingImage) throw new BackupArchiveError(`O ZIP não contém a foto ${missingImage}.`);

    return {
      backup,
      stagedImages,
      async cleanup(keepImages = false) {
        if (!keepImages) await removeStagedImages(imageBucket, [...stagedImages.values()]);
      },
    };
  } catch (error) {
    try { await pendingWrites; } catch (writeError) {
      if (!storageError) storageError = writeError;
    }
    await removeStagedImages(imageBucket, [...stagedImages.values()]);
    if (storageError) throw storageError;
    if (error instanceof BackupArchiveError) throw error;
    if (processingError instanceof BackupArchiveError) throw processingError;
    throw new BackupArchiveError('Não foi possível ler o arquivo ZIP.');
  }
}
