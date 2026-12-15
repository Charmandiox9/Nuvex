import { createHash } from 'node:crypto';
import { addAbortSignal, type Readable } from 'node:stream';
import { maxFileSize, partSize } from './storage';

// Same framing as the resumable upload fingerprint. Only server reads populate Entry.contentHash.
export async function contentHash(body: Readable, size: number): Promise<string> {
  const hashes: number[][] = [];
  let block = createHash('sha256');
  let received = 0;
  for await (const chunk of addAbortSignal(AbortSignal.timeout(10 * 60_000), body)) {
    if (!Buffer.isBuffer(chunk) || received + chunk.length > Math.min(size, maxFileSize)) {
      throw new Error('Contenido de archivo inválido.');
    }
    let offset = 0;
    while (offset < chunk.length) {
      const length = Math.min(partSize - received % partSize, chunk.length - offset);
      block.update(chunk.subarray(offset, offset + length));
      received += length;
      offset += length;
      if (received % partSize === 0) {
        hashes.push(Array.from(block.digest()));
        block = createHash('sha256');
      }
    }
  }
  if (received !== size) throw new Error('El tamaño del archivo no coincide.');
  if (received % partSize) hashes.push(Array.from(block.digest()));
  return createHash('sha256').update(JSON.stringify([size, hashes])).digest('hex');
}
