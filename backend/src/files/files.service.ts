import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import archiver from 'archiver';
import sharp from 'sharp';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { type Entry, Prisma } from '../../prisma/generated/client';
import { serialTransaction } from '../../prisma/transaction';
import { Database } from '../database/database.service';
import { AppException } from '../common/errors';
import { QueueService } from '../queue/queue.service';
import { contentHash } from '../storage/content-hash';
import { InvalidOriginalRange } from '../storage/jpeg-xl';
import { partSize, quotaBytes, Storage } from '../storage/storage';
import { recentStorageVolume, storageVolumeKey } from '../storage/volume';
import { cleanName, mediaKind, serializeEntry } from './file-entry';
import type { BatchBody, CompleteBody, ChangeBody, FolderBody, StorageOverview, UploadBody } from './files.dto';

type Db = Database['client'] | Prisma.TransactionClient;
type Destination = { ownerId: string; parentId: string; name: string };
type ListFilters = { kind?: string; mimePrefix?: string; minSize?: bigint; maxSize?: bigint; from?: Date; to?: Date };
const zipSegment = (name: string) => {
  const cleaned = Array.from(name).filter((char) => char !== '/' && char !== '\\' && char.charCodeAt(0) >= 32).join('').trim();
  return cleaned && !/^\.+$/.test(cleaned) ? cleaned : 'archivo';
};

@Injectable()
export class FilesService {
  constructor(
    private readonly db: Database,
    private readonly storage: Storage,
    private readonly queue: QueueService,
  ) {}

  async quota(ownerId: string) {
    const total = await this.db.client.entry.aggregate({ where: { ownerId }, _sum: { size: true } });
    return { used: (total._sum.size ?? 0n).toString(), quota: quotaBytes().toString() };
  }

  async storageOverview(ownerId: string): Promise<StorageOverview> {
    const [catalog, setting] = await Promise.all([
      this.db.client.$queryRaw<Pick<StorageOverview, 'used' | 'trashBytes' | 'failedMediaCount' | 'largestFiles' | 'categories' | 'duplicateGroups'>[]>`
        WITH RECURSIVE trash(id) AS (
          SELECT "id" FROM "Entry" WHERE "ownerId" = ${ownerId} AND "trashedAt" IS NOT NULL
          UNION
          SELECT child."id" FROM "Entry" child JOIN trash ON child."parentId" = trash.id WHERE child."ownerId" = ${ownerId}
        ), files AS (
          SELECT entry."id", entry."name", entry."parentId", entry."size", entry."mime", entry."contentHash", entry."mediaStatus", entry."updatedAt", trash.id IS NOT NULL AS trashed
          FROM "Entry" entry LEFT JOIN trash ON entry."id" = trash.id
          WHERE entry."ownerId" = ${ownerId} AND entry."kind" = 'file'
        ), categorized AS (
          SELECT CASE
            WHEN mime LIKE 'image/%' THEN 'image'
            WHEN mime LIKE 'video/%' THEN 'video'
            WHEN mime LIKE 'audio/%' THEN 'audio'
            WHEN mime = 'application/pdf' OR mime LIKE 'text/%' OR mime IN ('application/json', 'application/xml') THEN 'document'
            ELSE 'other'
          END AS category,
          size
          FROM files WHERE NOT trashed
        ), dupes AS (
          SELECT "contentHash" AS hash, MAX(size)::text AS size,
            jsonb_agg(jsonb_build_object('id', id, 'name', name, 'parentId', "parentId", 'updatedAt', "updatedAt") ORDER BY "updatedAt" ASC, id) AS files,
            (COUNT(*) - 1) * MAX(size) AS wasted
          FROM files
          WHERE NOT trashed AND "contentHash" IS NOT NULL AND size > 0
          GROUP BY "contentHash"
          HAVING COUNT(*) > 1
          ORDER BY wasted DESC
          LIMIT 20
        )
        SELECT COALESCE(SUM(size), 0)::text AS used,
          COALESCE(SUM(size) FILTER (WHERE trashed), 0)::text AS "trashBytes",
          COALESCE(COUNT(*) FILTER (WHERE NOT trashed AND "mediaStatus" = 'failed'), 0)::int AS "failedMediaCount",
          (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'parentId', "parentId", 'size', size::text) ORDER BY size DESC, id), '[]'::jsonb)
            FROM (SELECT id, name, "parentId", size FROM files WHERE NOT trashed ORDER BY size DESC, id LIMIT 10) largest) AS "largestFiles",
          (SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'bytes', total::text, 'count', cnt) ORDER BY total DESC), '[]'::jsonb)
            FROM (SELECT category, SUM(size) AS total, COUNT(*)::int AS cnt FROM categorized GROUP BY category) cats) AS categories,
          (SELECT COALESCE(jsonb_agg(jsonb_build_object('hash', hash, 'size', size, 'files', files) ORDER BY wasted DESC), '[]'::jsonb)
            FROM dupes) AS "duplicateGroups"
        FROM files`,
      this.db.client.setting.findUnique({ where: { key: storageVolumeKey } }),
    ]);
    // The aggregate returns one row even when the owner has no files.
    const [usage] = catalog;
    return { ...usage, quota: quotaBytes().toString(), volume: recentStorageVolume(setting?.value) };
  }

  async retryFailedMedia(ownerId: string) {
    const failed = await this.db.client.entry.findMany({
      where: { ownerId, kind: 'file', trashedAt: null, mediaStatus: 'failed' },
      select: { id: true, mime: true },
      take: 100,
    });
    let queued = 0;
    for (const row of failed) {
      if (!mediaKind(row.mime)) continue;
      await this.db.client.entry.updateMany({ where: { id: row.id, mediaStatus: 'failed' }, data: { mediaStatus: 'queued' } });
      const name = row.mime.startsWith('video/') ? 'transcode' : 'preview';
      const old = await this.queue.getJob(name + '-' + row.id);
      if (old && await old.isFailed()) await old.retry();
      else await this.queue.enqueue(name, row.id);
      queued++;
    }
    return { queued };
  }

  async process(ownerId: string, id: string, transcode: boolean) {
    const row = await this.active(ownerId, id);
    if (!mediaKind(row.mime)) throw new UnsupportedMediaTypeException();
    await this.db.client.entry.updateMany({ where: { id, mediaStatus: { not: 'processing' } }, data: { mediaStatus: 'queued' } });
    const name = transcode ? 'transcode' : 'preview';
    const old = await this.queue.getJob(name + '-' + id);
    if (old && await old.isFailed()) await old.retry();
    else await this.queue.enqueue(name, id);
  }

  async entry(ownerId: string, id: string, db: Db = this.db.client, trashed = false) {
    const row = await db.entry.findFirst({ where: { id, ownerId, ...(!trashed ? { trashedAt: null } : {}) } });
    if (!row) throw new AppException('files.notFound', 'Elemento no encontrado.', 404);
    return row;
  }

  async active(ownerId: string, id: string, db: Db = this.db.client) {
    const row = await this.entry(ownerId, id, db);
    let parentId = row.parentId;
    while (parentId) parentId = (await this.entry(ownerId, parentId, db)).parentId;
    return row;
  }

  async folder(ownerId: string, parentId: string, db: Db = this.db.client) {
    if (parentId && (await this.active(ownerId, parentId, db)).kind !== 'folder') {
      throw new BadRequestException('El destino debe ser una carpeta.');
    }
  }

  async available(db: Db, dest: Destination, except?: string, overwrite = false, keepBoth = false) {
    const where = { ...dest, trashedAt: null, ...(except ? { id: { not: except } } : {}) };
    const found = await db.entry.findFirst({ where });
    if (!found) return;
    if (overwrite && found.kind === 'file') {
      await db.entry.update({ where: { id: found.id }, data: { trashedAt: new Date() } });
      await db.audit.create({ data: { ownerId: dest.ownerId, action: 'file.trashed', target: found.id } });
      return;
    }
    const dot = dest.name.lastIndexOf('.');
    const extension = keepBoth && dot > 0 && dest.name.length - dot <= 16 ? dest.name.slice(dot) : '';
    const base = (extension ? dest.name.slice(0, dot) : dest.name).slice(0, 170);
    let index = 2;
    let suggestedName = base + ' (' + index + ')' + extension;
    while (await db.entry.findFirst({ where: { ...where, name: suggestedName }, select: { id: true } })) {
      suggestedName = base + ' (' + ++index + ')' + extension;
    }
    if (keepBoth) return suggestedName;
    throw new AppException('files.conflict', 'Ya existe un elemento con ese nombre.', 409, { suggestedName });
  }

  async folderPath(ownerId: string, id: string) {
    const rows = await this.db.client.$queryRaw<Entry[]>`
      WITH RECURSIVE path AS (
        SELECT * FROM "Entry" WHERE id = ${id} AND "ownerId" = ${ownerId} AND kind = 'folder' AND "trashedAt" IS NULL
        UNION
        SELECT parent.* FROM "Entry" parent JOIN path ON parent.id = path."parentId"
        WHERE parent."ownerId" = ${ownerId} AND parent.kind = 'folder' AND parent."trashedAt" IS NULL
      ) SELECT * FROM path`;
    const folders = new Map(rows.map(row => [row.id, row]));
    const path = [];
    while (id) {
      const folder = folders.get(id);
      if (!folder) throw new AppException('files.notFound', 'Carpeta no encontrada.', 404);
      folders.delete(id);
      path.push(serializeEntry(folder));
      id = folder.parentId;
    }
    return path.reverse();
  }

  private async visibleEntries(ownerId: string, rows: Entry[]) {
    if (!rows.length) return [];
    // UNION deduplicates common ancestors and terminates on cycles.
    const ancestors = await this.db.client.$queryRaw<Pick<Entry, 'id' | 'parentId' | 'name' | 'kind'>[]>`
      WITH RECURSIVE paths AS (
        SELECT id, "parentId", name, kind FROM "Entry"
        WHERE id IN (${Prisma.join(rows.map(row => row.id))}) AND "ownerId" = ${ownerId} AND "trashedAt" IS NULL
        UNION
        SELECT folder.id, folder."parentId", folder.name, folder.kind FROM paths JOIN "Entry" folder ON folder.id = paths."parentId"
        WHERE folder."ownerId" = ${ownerId} AND folder.kind = 'folder' AND folder."trashedAt" IS NULL
      ) SELECT * FROM paths`;
    const byId = new Map(ancestors.map(row => [row.id, row]));
    return rows.flatMap(row => {
      const current = byId.get(row.id);
      if (!current || current.parentId !== row.parentId) return [];
      const names: string[] = [];
      let parent = current.parentId;
      while (parent) {
        const folder = byId.get(parent);
        if (!folder || folder.kind !== 'folder' || names.length >= ancestors.length) return [];
        names.push(folder.name);
        parent = folder.parentId;
      }
      return [{ ...serializeEntry(row), location: names.reverse().join(' / ') }];
    });
  }

  async list(ownerId: string, parentId: string, search: string, view: string, cursor?: string, sort = 'name', filters: ListFilters = {}, limit = 100, offset?: number) {
    const take = Math.min(Math.max(Math.trunc(Number.isFinite(limit) ? limit : 100), 1), 100);
    if (view === 'files' && parentId) await this.folderPath(ownerId, parentId);
    const query = search.trim().slice(0, 200);
    const hasFilters = Boolean(filters.kind || filters.mimePrefix
      || filters.minSize !== undefined || filters.maxSize !== undefined || filters.from || filters.to);
    const global = view === 'gallery' || (view === 'files' && Boolean(query || hasFilters));
    const sortBy: Prisma.EntryOrderByWithRelationInput = sort === 'recent' ? { updatedAt: 'desc' } : sort === 'size' ? { size: 'desc' } : { name: 'asc' };
    // "folder" ordena después de "file" en texto: descendente deja las carpetas primero.
    const foldersFirst: Prisma.EntryOrderByWithRelationInput = { kind: 'desc' };
    const where: Prisma.EntryWhereInput = {
      ownerId, trashedAt: view === 'trash' ? { not: null } : null,
      ...(view === 'trash' ? { purging: false } : {}),
      ...(view === 'gallery' ? { mediaStatus: { not: 'none' } } : {}),
      ...(view === 'files' && !global ? { parentId } : {}),
      ...(query ? { name: { contains: query, mode: 'insensitive' } } : {}),
      ...(filters.kind ? { kind: filters.kind } : {}),
      ...(filters.mimePrefix ? { mime: { startsWith: filters.mimePrefix } } : {}),
      ...(filters.minSize !== undefined || filters.maxSize !== undefined ? {
        size: {
          ...(filters.minSize !== undefined ? { gte: filters.minSize } : {}),
          ...(filters.maxSize !== undefined ? { lte: filters.maxSize } : {}),
        },
      } : {}),
      ...(filters.from || filters.to ? {
        updatedAt: {
          ...(filters.from ? { gte: filters.from } : {}),
          ...(filters.to ? { lte: filters.to } : {}),
        },
      } : {}),
    };
    const skip = offset !== undefined ? Math.max(Math.trunc(Number.isFinite(offset) ? offset : 0), 0) : undefined;
    const batchSize = global ? 101 : take + 1;
    const totalPromise = (!cursor || skip !== undefined) ? this.db.client.entry.count({ where }) : Promise.resolve(undefined);
    const visible: ReturnType<typeof serializeEntry>[] = [];
    if (skip !== undefined && !global) {
      const rows = await this.db.client.entry.findMany({
        where,
        orderBy: [foldersFirst, sortBy, { id: 'asc' }],
        take: batchSize,
        skip,
      });
      visible.push(...rows.map(serializeEntry));
    } else {
      const fetchBatch = (after?: string, rawSkip = 0) => this.db.client.entry.findMany({
        where,
        orderBy: [foldersFirst, sortBy, { id: 'asc' }],
        take: batchSize,
        ...(after ? { cursor: { id: after }, skip: 1 } : rawSkip ? { skip: rawSkip } : {}),
      });
      let after = cursor;
      let skipped = 0;
      let rawSkip = skip ?? 0;
      do {
        const rows = await fetchBatch(after, rawSkip);
        rawSkip = 0;
        const pageRows = global ? await this.visibleEntries(ownerId, rows) : rows.map(serializeEntry);
        if (skip !== undefined && skipped < skip) {
          const need = skip - skipped;
          if (pageRows.length <= need) {
            skipped += pageRows.length;
          } else {
            skipped = skip;
            visible.push(...pageRows.slice(need));
          }
        } else {
          visible.push(...pageRows);
        }
        if (rows.length < batchSize) break;
        after = rows.at(-1)?.id;
      } while (visible.length <= take);
    }
    const totalCount = await totalPromise;
    return {
      items: visible.slice(0, take),
      nextCursor: visible.length > take ? visible[take - 1].id : undefined,
      ...(totalCount !== undefined ? { totalCount } : {}),
    };
  }

  async folderCreate(ownerId: string, body: FolderBody, reuse = false) {
    return serialTransaction(this.db.client, async (tx) => {
      const dest = { ownerId, parentId: body.parentId, name: cleanName(body.name) };
      await this.folder(ownerId, dest.parentId, tx);
      if (reuse) {
        const existing = await tx.entry.findFirst({ where: { ...dest, kind: 'folder', trashedAt: null } });
        if (existing) return serializeEntry(existing);
      }
      await this.available(tx, dest);
      return serializeEntry(await tx.entry.create({ data: { ...dest, kind: 'folder' } }));
    });
  }

  async update(ownerId: string, id: string, body: ChangeBody, restore = false) {
    return serialTransaction(this.db.client, async (tx) => {
      const row = restore ? await this.entry(ownerId, id, tx, true) : await this.active(ownerId, id, tx);
      if (restore && !row.trashedAt) throw new ConflictException('Este elemento ya está activo.');
      if (row.purging) throw new ConflictException('El elemento ya se está eliminando.');
      const dest = { ownerId, name: body.name === undefined ? row.name : cleanName(body.name), parentId: body.parentId ?? row.parentId };
      await this.folder(ownerId, dest.parentId, tx);
      let ancestor = dest.parentId;
      while (ancestor) {
        if (ancestor === id) throw new BadRequestException('La carpeta no puede contenerse a sí misma.');
        ancestor = (await this.entry(ownerId, ancestor, tx)).parentId;
      }
      await this.available(tx, dest, id, body.overwrite && row.kind === 'file');
      const updated = await tx.entry.update({ where: { id }, data: { ...dest, trashedAt: null } });
      if (restore) await tx.audit.create({ data: { ownerId, action: 'file.restored', target: id } });
      return serializeEntry(updated);
    });
  }

  async copy(ownerId: string, id: string, body: ChangeBody) {
    const originals: Entry[] = [];
    const source = await this.active(ownerId, id);
    async function collect(db: Db, row: Entry) {
      originals.push(row);
      if (originals.length > 500) throw new BadRequestException('Copia hasta 500 elementos por operación.');
      if (row.kind === 'folder') {
        const children = await db.entry.findMany({ where: { ownerId, parentId: row.id, trashedAt: null }, take: 501 - originals.length });
        for (const child of children) await collect(db, child);
      }
    }
    await collect(this.db.client, source);
    const remap = new Map(originals.map((row) => [row.id, randomUUID()]));
    const dest = { ownerId, parentId: body.parentId ?? source.parentId, name: body.name === undefined ? source.name : cleanName(body.name) };
    await this.folder(ownerId, dest.parentId);
    await this.available(this.db.client, dest);
    const copiedObjects: string[] = [];
    try {
      for (const row of originals) {
        if (!row.objectKey) continue;
        const key = 'original/' + remap.get(row.id);
        await this.storage.copy(row.objectKey, key);
        copiedObjects.push(key);
      }
      await serialTransaction(this.db.client, async (tx) => {
        await this.folder(ownerId, dest.parentId, tx);
        await this.available(tx, dest);
        await this.reserve(tx, ownerId, originals.reduce((sum, row) => sum + row.size, 0n));
        await tx.entry.createMany({ data: originals.map((row) => ({
          id: remap.get(row.id), ownerId, name: row.id === id ? dest.name : row.name,
          parentId: row.id === id ? dest.parentId : remap.get(row.parentId),
          kind: row.kind, mime: row.mime, size: row.size, contentHash: row.contentHash,
          objectKey: row.objectKey ? 'original/' + remap.get(row.id) : null,
          mediaStatus: mediaKind(row.mime) ? 'queued' : 'none',
        })) });
      });
    } catch (error) {
      await Promise.allSettled(copiedObjects.map((key) => this.storage.delete(key)));
      throw error;
    }
    await Promise.allSettled(originals.filter((row) => mediaKind(row.mime)).map((row) =>
      this.queue.enqueue('preview', remap.get(row.id)!)));
    return serializeEntry(await this.entry(ownerId, remap.get(id)!));
  }

  async batch(ownerId: string, body: BatchBody) {
    const { action, ids, parentId } = body;
    if ((action === 'move' || action === 'copy') && parentId === undefined) {
      throw new BadRequestException('Elige la carpeta de destino.');
    }
    if (action === 'purge' && !body.confirmed) throw new BadRequestException('Confirma el borrado definitivo.');
    const items: { id: string; status: number }[] = [];
    // Sequential work bounds storage pressure. Each operation retains its own transaction.
    for (const id of ids) {
      try {
        const changes = { parentId, overwrite: false };
        if (action === 'trash') await this.trash(ownerId, id);
        else if (action === 'purge') await this.remove(ownerId, id, true);
        else if (action === 'copy') await this.copy(ownerId, id, changes);
        else await this.update(ownerId, id, changes, action === 'restore');
        items.push({ id, status: action === 'purge' ? 202 : 200 });
      } catch (error) {
        items.push({ id, status: error instanceof HttpException ? error.getStatus() : 500 });
      }
    }
    return { items };
  }

  async trash(ownerId: string, id: string) {
    await this.active(ownerId, id);
    await this.db.client.$transaction(async tx => {
      const changed = await tx.entry.updateMany({ where: { id, ownerId, trashedAt: null }, data: { trashedAt: new Date() } });
      if (changed.count) await tx.audit.create({ data: { ownerId, action: 'file.trashed', target: id } });
    });
  }

  async remove(ownerId: string, id: string, confirmed: boolean) {
    const row = await this.entry(ownerId, id, this.db.client, true);
    if (!row.trashedAt || !confirmed) throw new AppException('files.confirmPurge', 'Confirma el borrado de un elemento de la papelera.', 400);
    await this.db.client.$transaction(async tx => {
      const claimed = await tx.entry.updateMany({
        where: { id, ownerId, trashedAt: { not: null }, purging: false }, data: { purging: true },
      });
      if (claimed.count) await tx.audit.create({ data: { ownerId, action: 'file.purge.requested', target: id } });
      else if (!await tx.entry.findFirst({ where: { id, ownerId, purging: true, trashedAt: { not: null } } })) {
        throw new ConflictException('El elemento ya fue restaurado.');
      }
    });
    await this.queue.enqueue('purge', id);
  }

  async setIcon(ownerId: string, id: string, req: Request) {
    const row = await this.active(ownerId, id);
    if (row.kind !== 'folder') throw new BadRequestException('El icono solo aplica a carpetas.');
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      received += bytes.length;
      if (received > 5_000_000) throw new BadRequestException('La imagen es demasiado grande.');
      chunks.push(bytes);
    }
    if (!received) throw new BadRequestException('Falta la imagen.');
    const image = sharp(Buffer.concat(chunks, received), { limitInputPixels: 40_000_000 });
    const info = await image.metadata();
    if (!info.format || !['jpeg', 'png', 'webp', 'gif', 'heif'].includes(info.format)) {
      throw new UnsupportedMediaTypeException('Formato de imagen no admitido.');
    }
    const output = await image.rotate().resize({ width: 256, height: 256, fit: 'cover' }).webp({ quality: 82 }).toBuffer();
    const key = 'icons/' + ownerId + '/' + id + '.webp';
    await this.storage.put(key, output, output.length);
    await this.db.client.entry.update({ where: { id }, data: { iconKey: key } });
    return serializeEntry(await this.entry(ownerId, id));
  }

  async removeIcon(ownerId: string, id: string) {
    const row = await this.active(ownerId, id);
    if (row.iconKey) await this.storage.delete(row.iconKey).catch(() => undefined);
    await this.db.client.entry.update({ where: { id }, data: { iconKey: null } });
  }

  async reserve(tx: Db, ownerId: string, extra: bigint) {
    const [existing, pending] = await Promise.all([
      tx.entry.aggregate({ where: { ownerId }, _sum: { size: true } }),
      tx.upload.aggregate({ where: { ownerId, state: { in: ['open', 'finished-object'] } }, _sum: { expectedSize: true } }),
    ]);
    if ((existing._sum.size ?? 0n) + (pending._sum.expectedSize ?? 0n) + extra > quotaBytes()) {
      throw new HttpException('No queda espacio en la cuota del propietario.', 413);
    }
  }

  private async checkDuplicate(db: Db, ownerId: string, hash: string, size: bigint) {
    // Only a chain reaching the root is visible. Never expose names from trashed branches.
    const [match] = await db.$queryRaw<{ name: string }[]>`
      WITH RECURSIVE paths(id, parent, name) AS (
        SELECT id, "parentId", name FROM "Entry"
        WHERE "ownerId" = ${ownerId} AND "contentHash" = ${hash} AND size = ${size}
          AND "trashedAt" IS NULL AND kind = 'file'
        UNION
        SELECT paths.id, folder."parentId", paths.name FROM paths JOIN "Entry" folder ON folder.id = paths.parent
        WHERE folder."ownerId" = ${ownerId} AND folder.kind = 'folder' AND folder."trashedAt" IS NULL
      ) SELECT name FROM paths WHERE parent = '' LIMIT 1`;
    if (match) throw new AppException('files.duplicate', 'Ya existe un archivo con este contenido.', 409, { duplicateName: match.name });
  }

  async uploadStart(ownerId: string, body: UploadBody) {
    const name = cleanName(body.name);
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(body.mime) ? body.mime.toLowerCase() : 'application/octet-stream';
    const id = randomUUID();
    const objectKey = 'original/' + id;
    if (body.duplicates === 'ask') await this.checkDuplicate(this.db.client, ownerId, body.fingerprint, BigInt(body.size));
    const multipartId = body.size ? await this.storage.start(objectKey) : null;
    try {
      await serialTransaction(this.db.client, async (tx) => {
        await this.folder(ownerId, body.parentId, tx);
        // Finalization rechecks the target before making the upload visible.
        if (!body.overwrite && body.duplicates !== 'keep') await this.available(tx, { ownerId, parentId: body.parentId, name });
        await this.reserve(tx, ownerId, BigInt(body.size));
        await tx.upload.create({ data: {
          id, ownerId, parentId: body.parentId, name, mime, expectedSize: BigInt(body.size),
          fingerprint: body.fingerprint, objectKey, multipartId,
        } });
      });
    } catch (error) {
      if (multipartId) await this.storage.abort(objectKey, multipartId).catch(() => undefined);
      throw error;
    }
    return { id, partSize };
  }

  async upload(ownerId: string, id: string) {
    const upload = await this.db.client.upload.findFirst({ where: { id, ownerId } });
    if (!upload) throw new NotFoundException('Subida no encontrada.');
    return upload;
  }

  async uploadStatus(ownerId: string, id: string) {
    const row = await this.upload(ownerId, id);
    let state = row.state;
    const parts = row.state === 'open' && row.multipartId
      ? await this.storage.parts(row.objectKey, row.multipartId).catch(async (error: unknown) => {
        const object = await this.storage.head(row.objectKey).catch(() => null);
        if (object?.ContentLength !== Number(row.expectedSize)) throw error;
        const changed = await this.db.client.upload.updateMany({
          where: { id, ownerId, state: 'open' }, data: { state: 'finished-object' },
        });
        state = changed.count ? 'finished-object' : (await this.upload(ownerId, id)).state;
        return [];
      }) : [];
    return { id, state, fingerprint: row.fingerprint, name: row.name, size: Number(row.expectedSize), partSize, parts };
  }

  async uploadPart(ownerId: string, id: string, number: number, req: Request) {
    const row = await this.upload(ownerId, id);
    const size = Number(row.expectedSize);
    if (row.state !== 'open' || !row.multipartId || !Number.isInteger(number) || number < 1 || number > Math.ceil(size / partSize)) {
      throw new BadRequestException('Parte de subida inválida.');
    }
    const expected = Math.min(partSize, size - (number - 1) * partSize);
    if (Number(req.get('content-length')) !== expected || (req.get('content-type') ?? '') !== 'application/octet-stream') {
      throw new BadRequestException('Longitud o tipo del bloque inválido.');
    }
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of req) {
      const bytes = Buffer.from(chunk);
      received += bytes.length;
      if (received > expected) throw new BadRequestException('Bloque demasiado grande.');
      chunks.push(bytes);
    }
    if (received !== expected) throw new BadRequestException('Bloque incompleto.');
    await this.storage.putPart(row.objectKey, row.multipartId, number, Buffer.concat(chunks, received));
    await this.db.client.upload.updateMany({ where: { id, state: 'open' }, data: { updatedAt: new Date() } });
  }

  async uploadComplete(ownerId: string, id: string, body: CompleteBody) {
    const row = await this.upload(ownerId, id);
    if (row.state === 'completed' && row.entryId) return serializeEntry(await this.entry(ownerId, row.entryId));
    if (!['open', 'finished-object'].includes(row.state)) throw new ConflictException('La subida ya no está activa.');
    let object = await this.storage.head(row.objectKey).catch(() => null);
    if (!object && row.multipartId) {
      const parts = await this.storage.parts(row.objectKey, row.multipartId);
      const size = Number(row.expectedSize);
      if (parts.length !== Math.ceil(size / partSize) || parts.some((item, index) =>
        item.PartNumber !== index + 1 || item.Size !== Math.min(partSize, size - index * partSize))) {
        throw new ConflictException('Faltan partes para finalizar esta subida.');
      }
      await this.storage.complete(row.objectKey, row.multipartId, parts).catch(async (error: unknown) => {
        if (!(await this.storage.head(row.objectKey).catch(() => null))) throw error;
      });
    } else if (!object) {
      await this.storage.put(row.objectKey, Buffer.alloc(0), 0);
    }
    object ??= await this.storage.head(row.objectKey);
    if (object.ContentLength !== Number(row.expectedSize)) throw new ConflictException('El tamaño almacenado no coincide.');
    await this.db.client.upload.updateMany({ where: { id, state: 'open' }, data: { state: 'finished-object' } });
    const original = await this.storage.readOriginal(row.objectKey);
    if (!original.Body) throw new ConflictException('No se pudo verificar el archivo.');
    const hash = await contentHash(original.Body, Number(row.expectedSize));
    const result = await serialTransaction(this.db.client, async (tx) => {
      const fresh = await tx.upload.findUniqueOrThrow({ where: { id } });
      if (fresh.state === 'completed' && fresh.entryId) return tx.entry.findUniqueOrThrow({ where: { id: fresh.entryId } });
      if (fresh.state !== 'finished-object') throw new ConflictException('La subida ya no está activa.');
      await this.folder(ownerId, fresh.parentId, tx);
      const dest = { ownerId, parentId: fresh.parentId, name: fresh.name };
      if (body.duplicates === 'ask') await this.checkDuplicate(tx, ownerId, hash, fresh.expectedSize);
      const keep = body.duplicates === 'keep';
      dest.name = await this.available(tx, dest, undefined, !keep && body.overwrite, keep) ?? dest.name;
      const created = await tx.entry.create({ data: {
        ...dest, id, contentHash: hash, mime: fresh.mime, size: fresh.expectedSize,
        objectKey: fresh.objectKey, kind: 'file', mediaStatus: mediaKind(fresh.mime) ? 'queued' : 'none',
      } });
      await tx.upload.update({ where: { id }, data: { state: 'completed', entryId: created.id } });
      return created;
    });
    if (result.mediaStatus === 'queued') await this.queue.enqueue('preview', id).catch(() => undefined);
    return serializeEntry(result);
  }

  async uploadCancel(ownerId: string, id: string) {
    const row = await this.upload(ownerId, id);
    await this.db.client.upload.updateMany({
      where: { id: row.id, state: { in: ['open', 'finished-object'] } }, data: { state: 'cancelled' },
    });
  }



  async stream(res: Response, req: Request, key: string, mime: string, download?: string) {
    let range = req.get('range');
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) throw new AppException('files.range', 'Rango inválido.', 416);
    if (range === 'bytes=0-' && req.method === 'HEAD') range = undefined;
    const read = download ? this.storage.readOriginal(key, range) : this.storage.read(key, range);
    const object = await read.catch((error: unknown) => {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 416 || error instanceof InvalidOriginalRange) throw new AppException('files.range', 'Rango fuera del archivo.', 416);
      if (status === 404) throw new NotFoundException('Archivo no disponible.');
      throw error;
    });
    res.set({ 'Accept-Ranges': 'bytes', 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    if (object.ContentLength !== undefined) res.set('Content-Length', String(object.ContentLength));
    if (object.ContentRange) res.status(206).set('Content-Range', object.ContentRange);
    if (download) res.attachment(download).type('application/octet-stream');
    if (!object.Body) throw new NotFoundException('Archivo no disponible.');
    await pipeline(object.Body as Readable, res);
  }

  async updateTextContent(ownerId: string, id: string, content: string) {
    const row = await this.active(ownerId, id);
    if (row.kind !== 'file' || !row.objectKey) throw new BadRequestException('Solo se pueden editar archivos.');
    const buffer = Buffer.from(content, 'utf8');
    if (buffer.length > 512_000) throw new BadRequestException('El archivo supera el límite de edición en línea.');
    const { used, quota } = await this.quota(ownerId);
    if (BigInt(used) - row.size + BigInt(buffer.length) > BigInt(quota)) {
      throw new HttpException('No hay espacio disponible en tu cuota.', 413);
    }
    const contentHash = createHash('sha256').update(buffer).digest('hex');
    await this.storage.put(row.objectKey, buffer, buffer.length);
    await this.db.client.entry.update({ where: { id }, data: { size: BigInt(buffer.length), contentHash } });
    return { size: buffer.length.toString() };
  }

  async content(ownerId: string, id: string, mode: string, req: Request, res: Response) {
    const row = await this.active(ownerId, id);
    if (mode === 'icon') {
      if (!row.iconKey) throw new NotFoundException('Icono no disponible.');
      return this.stream(res, req, row.iconKey, 'image/webp');
    }
    if (!row.objectKey) throw new NotFoundException('Archivo no encontrado.');
    if (mode === 'download') return this.stream(res, req, row.objectKey, row.mime, row.name);
    if (mode === 'thumb' && (row.previewKey || row.posterKey)) return this.stream(res, req, (row.posterKey ?? row.previewKey)!, 'image/webp');
    if (mode === 'preview' && row.previewKey) return this.stream(res, req, row.previewKey, 'image/webp');
    if (mode === 'preview' && row.videoKey) return this.stream(res, req, row.videoKey, row.videoKey === row.objectKey ? row.mime : 'video/mp4');
    if (mode === 'preview' && row.mime.startsWith('audio/')) return this.stream(res, req, row.objectKey, row.mime);
    throw new AppException('files.previewUnavailable', 'La vista previa todavía no está disponible.', 415);
  }

  async archive(ownerId: string, id: string, res: Response) {
    const root = await this.active(ownerId, id);
    if (root.kind !== 'folder') throw new AppException('files.notFolder', 'Solo se pueden descargar carpetas.', 400);
    const maxEntries = 100_000;
    const nodes: { row: Entry; path: string }[] = [];
    const queue: { row: Entry; path: string }[] = [{ row: root, path: zipSegment(root.name) }];
    while (queue.length) {
      const node = queue.shift()!;
      nodes.push(node);
      if (node.row.kind !== 'folder') continue;
      if (nodes.length > maxEntries) throw new HttpException('La carpeta es demasiado grande para descargarla.', 413);
      const children = await this.db.client.entry.findMany({
        where: { ownerId, parentId: node.row.id, trashedAt: null }, orderBy: { name: 'asc' },
      });
      for (const child of children) queue.push({ row: child, path: node.path + '/' + zipSegment(child.name) });
    }
    const base = zipSegment(root.name);
    res.attachment(base + '.zip');
    res.set({ 'Content-Type': 'application/zip', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (error) => { if (!res.destroyed) res.destroy(error); });
    res.on('close', () => { if (!res.writableEnded) archive.destroy(); });
    archive.pipe(res);
    for (const { row, path } of nodes) {
      if (res.destroyed) return;
      if (row.kind !== 'file' || !row.objectKey) continue;
      const { Body: body } = await this.storage.readOriginal(row.objectKey);
      if (res.destroyed) { body?.destroy(); return; }
      if (!body) continue;
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        body.once('end', finish);
        body.once('error', finish);
        body.once('close', finish);
        archive.append(body, { name: path });
      });
    }
    if (!res.destroyed) await archive.finalize();
  }
}
