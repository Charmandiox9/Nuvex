require('dotenv/config');
const { randomUUID } = require('node:crypto');
const { hash } = require('@node-rs/argon2');
const { Secret, TOTP } = require('otpauth');
const { NestFactory } = require('@nestjs/core');
const request = require('supertest');
const { createDatabase } = require('../dist/prisma/client');
const { AppModule } = require('../dist/src/app.module');
const { configure } = require('../dist/src/http/setup');
const { Storage } = require('../dist/src/storage/storage');

const suite = process.env.NUVEX_INTEGRATION === '1' ? describe : describe.skip;
suite('Enlaces compartidos: QR y envio', () => {
  let app, database, server, client, owner;
  const username = ('share-' + randomUUID()).slice(0, 30);
  const password = 'share password 123456';
  const prefix = '/api/v1';
  const write = (agent, method, path) => agent[method](prefix + path).set('X-Nuvex-Request', '1');

  beforeAll(async () => {
    database = createDatabase();
    owner = await database.owner.create({ data: { username, passwordHash: await hash(password) } });
    app = await NestFactory.create(AppModule, { logger: false });
    configure(app);
    await app.listen(0, '127.0.0.1');
    server = app.getHttpServer();
    client = request.agent(server);
    const login = await write(client, 'post', '/auth/login').send({ username, password }).expect(200);
    await write(client, 'post', '/auth/totp').send({ code: new TOTP({ secret: Secret.fromBase32(login.body.setupKey) }).generate() }).expect(200);
  });

  afterAll(async () => {
    if (database && owner) {
      const storage = new Storage();
      const entries = await database.entry.findMany({ where: { ownerId: owner.id } });
      await Promise.allSettled(entries.flatMap((row) => row.objectKey ? [storage.delete(row.objectKey)] : []));
      const shares = await database.share.findMany({ where: { ownerId: owner.id }, select: { id: true } });
      await database.guestSession.deleteMany({ where: { shareId: { in: shares.map((row) => row.id) } } });
      await database.share.deleteMany({ where: { ownerId: owner.id } });
      await database.audit.deleteMany({ where: { ownerId: owner.id } });
      await database.session.deleteMany({ where: { ownerId: owner.id } });
      await database.entry.deleteMany({ where: { ownerId: owner.id } });
      await database.owner.delete({ where: { id: owner.id } });
    }
    await database?.$disconnect();
    if (app) await app.close();
  });

  test('pagina más de 100 enlaces y separa los estados sin exponer códigos', async () => {
    const ownerId = owner.id;
    const entry = await database.entry.create({ data: { ownerId, name: 'Informes', kind: 'folder' } });
    const createdAt = new Date();
    const ids = Array.from({ length: 105 }, () => randomUUID()).sort().reverse();
    await database.share.createMany({ data: ids.map((id, i) => ({
      id, ownerId, entryId: entry.id, createdAt, maxUses: 1, remaining: i < 3 ? 0 : 1,
      codeHash: randomUUID(), expiresAt: new Date(Date.now() + (i < 2 ? -60000 : 60000)),
      revokedAt: i === 0 ? createdAt : null,
    })) });
    const url = prefix + '/shares/page';
    await request(server).get(url).expect(401);
    for (const query of ['limit=0', 'limit=101', 'status=other', 'cursor=invalid']) {
      await client.get(url + '?' + query).expect(400);
    }
    const first = (await client.get(url + '?limit=100').expect(200)).body;
    expect(first.items[0]).not.toHaveProperty('codeHash');
    const last = (await client.get(url + '?cursor=' + first.nextCursor).expect(200)).body;
    expect([...first.items, ...last.items].map(row => row.id)).toEqual(ids);
    expect(last.nextCursor).toBeUndefined();
    for (const [i, status] of ['revoked', 'expired', 'exhausted', 'active'].entries()) {
      const { body } = await client.get(url + '?status=' + status).expect(200);
      expect(body.items[0]).toMatchObject({ id: ids[i], status, entryName: 'Informes' });
      expect(body.items.every(item => item.status === status)).toBe(true);
    }
    await write(client, 'delete', '/shares/' + ids[104]).expect(204);
    expect((await client.get(url + '?status=revoked')).body.items.map(row => row.id)).toEqual([ids[0], ids[104]]);
    expect((await client.get(prefix + '/shares')).body).toHaveLength(100);
  });

  test('incluye QR en la creacion y valida el envio', async () => {
    const bytes = Buffer.from('documento');
    const upload = await write(client, 'post', '/uploads').send({ name: 'documento.txt', mime: 'text/plain', size: bytes.length, parentId: '', fingerprint: 'share' }).expect(201);
    const path = '/uploads/' + upload.body.id;
    await write(client, 'put', path + '/parts/1').set('Content-Type', 'application/octet-stream').send(bytes).expect(204);
    const entry = await write(client, 'post', path + '/complete').send({}).expect(201);

    const share = await write(client, 'post', '/shares').send({ entryId: entry.body.id, uses: 2 }).expect(201);
    expect(share.body.path).toBe('/s/' + share.body.id);
    expect(share.body.qr).toMatch(/^data:image\/png;base64,/);

    await write(client, 'post', '/shares/' + share.body.id + '/send').send({ to: 'alguien@ejemplo.com', code: 'ZZZZZZ' }).expect(403);

    if (!process.env.RESEND_API_KEY || !process.env.NUVEX_ALERT_FROM) {
      await write(client, 'post', '/shares/' + share.body.id + '/send').send({ to: 'alguien@ejemplo.com', code: share.body.code }).expect(503);
    }
  });

  test('limita las descargas del enlace', async () => {
    const bytes = Buffer.from('documento');
    const upload = await write(client, 'post', '/uploads').send({ name: 'limite.txt', mime: 'text/plain', size: bytes.length, parentId: '', fingerprint: 'limit' }).expect(201);
    const path = '/uploads/' + upload.body.id;
    await write(client, 'put', path + '/parts/1').set('Content-Type', 'application/octet-stream').send(bytes).expect(204);
    const entry = await write(client, 'post', path + '/complete').send({}).expect(201);

    const share = await write(client, 'post', '/shares').send({ entryId: entry.body.id, uses: 3, allowDownload: true, maxDownloads: 1 }).expect(201);
    const guest = request.agent(server);
    const guestPath = '/guest/' + share.body.id;
    await write(guest, 'post', guestPath + '/redeem').send({ code: share.body.code }).expect(200);
    await guest.get(prefix + guestPath + '/content/' + entry.body.id + '?mode=download').expect(200);
    const blocked = await guest.get(prefix + guestPath + '/content/' + entry.body.id + '?mode=download').expect(403);
    expect(blocked.body.code).toBe('share.downloadsExhausted');
  });

  test('revoca también las sesiones con el último canje y conserva otros propietarios', async () => {
    const ownerId = owner.id;
    const entry = await database.entry.create({ data: { ownerId, name: 'Prueba', kind: 'folder' } });
    const link = (await write(client, 'post', '/shares').send({ entryId: entry.id, uses: 1 }).expect(201)).body;
    const guest = request.agent(server);
    const path = '/guest/' + link.id;
    await write(guest, 'post', path + '/redeem').send({ code: link.code }).expect(200);
    await guest.get(prefix + path).expect(200);
    const other = await database.share.create({ data: {
      ownerId: randomUUID(), entryId: randomUUID(), maxUses: 1, remaining: 1,
      expiresAt: new Date(Date.now() + 60000), codeHash: randomUUID(),
    } });
    try {
      await write(guest, 'post', '/shares/revoke-all').send({}).expect(401);
      const results = await Promise.all([1, 2].map(() => write(client, 'post', '/shares/revoke-all').send({}).expect(200)));
      expect(results.filter(res => res.body.revoked > 0)).toHaveLength(1);
      expect((await database.share.findUniqueOrThrow({ where: { id: other.id } })).revokedAt).toBeNull();
      await guest.get(prefix + path).expect(403);
      const events = await database.audit.findMany({ where: { ownerId } });
      expect(events.filter(row => row.action === 'share.revoked.all')).toHaveLength(1);
      expect(events.some(row => row.target === link.id && row.action === 'share.created.preview')).toBe(true);
      expect(JSON.stringify(events)).not.toContain(link.code);
    } finally { await database.share.delete({ where: { id: other.id } }); }
  });
});
