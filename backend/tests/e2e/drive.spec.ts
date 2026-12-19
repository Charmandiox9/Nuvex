import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { hash } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';

const input = { username: 'pw-' + randomUUID().slice(0, 12), password: 'nuvex playwright test password' };

test.beforeAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const db = createDatabase();
  try { await db.owner.create({ data: { username: input.username, passwordHash: await hash(input.password) } }); }
  finally { await db.$disconnect(); }
});

test.afterAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const { Storage } = await import('../../dist/src/storage/storage.js');
  const db = createDatabase();
  const storage = new Storage();
  try {
    const owner = await db.owner.findUnique({ where: { username: input.username } });
    if (!owner) return;
    const ownerId = owner.id;
    const entries = await db.entry.findMany({ where: { ownerId } });
    await Promise.allSettled(entries.flatMap((row) => row.objectKey ? [storage.delete(row.objectKey)] : []));
    const shares = await db.share.findMany({ where: { ownerId }, select: { id: true } });
    await db.guestSession.deleteMany({ where: { shareId: { in: shares.map((row) => row.id) } } });
    await db.share.deleteMany({ where: { ownerId } });
    await db.audit.deleteMany({ where: { ownerId } });
    await db.upload.deleteMany({ where: { ownerId } });
    await db.entry.deleteMany({ where: { ownerId } });
    await db.session.deleteMany({ where: { ownerId } });
    await db.owner.delete({ where: { id: ownerId } });
  } finally { await db.$disconnect(); }
});

test('configura TOTP, sube, renombra, comparte y restaura', async ({ page, browser }, info) => {
  await page.goto('/drive/storage');
  await expect(page).toHaveURL(/\?next=%2Fdrive%2Fstorage$/);
  expect((await page.request.get('/api/v1/storage/overview')).status()).toBe(401);
  await page.screenshot({ path: info.outputPath('inicio.png') });
  await page.getByLabel('Usuario', { exact: true }).fill(input.username);
  await page.getByLabel('Contraseña', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Configura tu autenticador' })).toBeVisible();
  const key = await page.locator('.setup code').textContent();
  const code = new TOTP({ secret: Secret.fromBase32(key!) }).generate();
  await page.getByLabel('Código de verificación').fill(code);
  await page.getByRole('button', { name: 'Verificar y entrar' }).click();
  await page.getByRole('button', { name: 'Abrir mi drive' }).click();
  await expect(page).toHaveURL(/\/drive\/storage$/);
  const navigation = page.getByRole('navigation', { name: 'Drive' });
  await navigation.getByRole('link', { name: 'Mis archivos' }).click();
  await expect(page.getByRole('heading', { name: 'Mis archivos' })).toBeVisible();
  await page.getByRole('button', { name: 'Nueva carpeta' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Documentos');
  await page.getByRole('dialog').getByRole('button', { name: 'Nueva carpeta' }).click();
  const folderLink = page.getByRole('link', { name: /^Documentos/ });
  const folderPath = await folderLink.getAttribute('href');
  expect(folderPath).toMatch(/^\/drive\/folders\/[\da-f-]{36}$/);
  await folderLink.click();
  await expect(page).toHaveURL(new RegExp(`${folderPath}$`));
  await page.getByRole('button', { name: 'Nueva carpeta' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Subcarpeta');
  await page.getByRole('dialog').getByRole('button', { name: 'Nueva carpeta' }).click();
  const nestedRow = page.getByRole('article').filter({ has: page.getByRole('link', { name: /^Subcarpeta/ }) });
  await nestedRow.getByRole('button', { name: 'Acciones del elemento' }).click();
  await page.getByRole('menuitem', { name: 'Abrir', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Subcarpeta' })).toBeVisible();
  const nestedUrl = page.url();
  await navigation.getByRole('link', { name: 'Galería' }).click();
  await expect(page).toHaveURL(/\/drive\/gallery$/);
  await page.goBack();
  await expect(page).toHaveURL(nestedUrl);
  await expect(page.getByRole('heading', { name: 'Subcarpeta' })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/drive\/gallery$/);
  await page.goto(nestedUrl);
  await expect(page.getByRole('heading', { name: 'Subcarpeta' })).toBeVisible();
  const queries: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/graphql') && request.method() === 'POST') {
      queries.push(request.postDataJSON().query);
    }
  });
  await page.clock.install();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Subcarpeta' })).toBeVisible();
  await expect(page.locator('.empty')).toBeVisible();
  expect(queries.filter(query => query.includes('query FolderPath'))).toHaveLength(1);
  expect(queries.some(query => query.includes('query Preview'))).toBe(false);
  await page.clock.fastForward(10_000);
  expect(queries.filter(query => query.includes('query Drive'))).toHaveLength(1);
  await page.locator('.workspace-heading').getByRole('link', { name: 'Documentos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Documentos' })).toBeVisible();
  let releaseParts = () => {};
  const partsPaused = new Promise<void>((resolve) => { releaseParts = resolve; });
  const attempts: string[] = [];
  const firstParts: string[] = [];
  const blockBytes = 8 * 1024 ** 2;
  await page.route('**/api/v1/uploads/*/parts/*', async (route) => {
    const request = route.request();
    if (request.url().endsWith('/parts/2')) {
      attempts.push(request.url());
      if (attempts.length === 1) { await route.abort(); return; }
    } else {
      if (request.postDataBuffer()?.length === blockBytes) firstParts.push(request.url());
      await partsPaused;
    }
    await route.continue();
  });
  const choose = async (files: { name: string; mimeType: string; buffer: Buffer }[]) => {
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Subir archivos' }).click(),
    ]);
    await picker.setFiles(files);
  };
  await choose(['nota.txt', 'apuntes.txt', 'lista.txt'].map((name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })));
  await expect(page.getByRole('heading', { name: 'Documentos' })).toBeVisible();
  await choose([{ name: 'reintento.txt', mimeType: 'text/plain', buffer: Buffer.alloc(blockBytes + 1, 65) }]);
  const summary = page.locator('.topbar').getByRole('button', { name: /^Ver transferencias/ });
  await expect(summary).toHaveText(/En curso: 3 · En cola: 1/);
  await summary.click();
  await expect(page).toHaveURL(/\/drive\/transfers$/);
  await expect(page.getByRole('heading', { name: 'Transferencias', exact: true })).toBeVisible();
  releaseParts();
  await page.getByRole('button', { name: 'Reintentar reintento.txt' }).click();
  await expect(page.locator('.transfer').getByText(/Completada/)).toHaveCount(4);
  const transferSearch = page.getByRole('searchbox', { name: 'Buscar transferencias' });
  await transferSearch.fill('REINTENTO');
  await expect(page.locator('.transfer')).toHaveCount(1);
  await page.locator('.transfer-filter select').selectOption('interrupted');
  await expect(page.locator('.transfer')).toHaveCount(0);
  await page.locator('.transfer-filter select').selectOption('completed');
  await transferSearch.clear();
  await expect(page.locator('.transfer')).toHaveCount(4);
  await page.screenshot({ path: info.outputPath('transferencias.png'), fullPage: true });
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
  expect(firstParts).toEqual([attempts[0].replace(/2$/, '1')]);
  await expect(page.getByText('Procesos conectados', { exact: true })).toBeVisible();
  for (const action of ['Omitir', 'Conservar ambos']) {
    await navigation.getByRole('link', { name: 'Mis archivos', exact: true }).click();
    await choose([{ name: 'apuntes.txt', mimeType: 'text/plain', buffer: Buffer.from('apuntes.txt') }]);
    await expect(summary).toContainText('Duplicados por revisar: 1');
    await summary.click();
    await expect(page.getByText('El contenido coincide con «apuntes.txt».')).toBeVisible();
    await expect(page.getByText('Procesos conectados', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (action === 'Omitir') await page.screenshot({ path: info.outputPath('duplicado.png'), fullPage: true });
    await page.getByRole('button', { name: action, exact: true }).click();
    if (action === 'Omitir') await expect(page.getByText(/La subida se omitió/)).toBeVisible();
    else await expect(page.locator('.transfer').getByText(/Completada/)).toHaveCount(5);
  }
  await navigation.getByRole('link', { name: 'Mis archivos', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Seleccionar apuntes.txt', exact: true })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Seleccionar apuntes (2).txt', exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Seleccionar nota.txt' }).check();
  await page.getByRole('button', { name: 'Renombrar', exact: true }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('renombrado.txt');
  await page.getByRole('dialog').getByRole('button', { name: 'Renombrar' }).click();
  await page.getByRole('checkbox', { name: 'Seleccionar renombrado.txt' }).check();
  await page.screenshot({ path: info.outputPath('explorador.png') });
  await page.getByRole('button', { name: 'Compartir', exact: true }).click();
  await page.getByLabel('Permitir descargas').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Compartir', exact: true }).click();
  const url = await page.getByLabel('Enlace', { exact: true }).inputValue();
  const invitation = await page.getByLabel('Código de invitado').inputValue();
  const context = await browser.newContext();
  try {
    const guest = await context.newPage();
    await guest.goto(url);
    await guest.getByLabel('Código de invitado').fill(invitation);
    await guest.getByRole('button', { name: 'Abrir enlace' }).click();
    await expect(guest.getByRole('heading', { name: 'renombrado.txt' })).toBeVisible();
    await guest.reload();
    await expect(guest.getByRole('link', { name: 'Descargar' })).toBeVisible();
    expect((await guest.request.get('/api/v1/storage/overview')).status()).toBe(401);
  } finally { await context.close(); }
  await page.getByRole('dialog', { name: 'Compartir' }).getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('button', { name: 'Mover a papelera' }).click();
  await navigation.getByRole('link', { name: 'Papelera', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Seleccionar renombrado.txt' }).check();
  await page.getByRole('button', { name: 'Restaurar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restaurar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'La papelera está vacía' })).toBeVisible();
  const storageButton = navigation.getByRole('link', { name: 'Almacenamiento', exact: true });
  await storageButton.click();
  const quota = page.getByRole('region', { name: 'Cuota de Nuvex' });
  const volume = page.getByRole('region', { name: 'Volumen de archivos' });
  const trash = page.getByRole('region', { name: 'Peso de la papelera' });
  const largest = page.getByRole('region', { name: 'Archivos más grandes' });
  await expect(trash.getByText('0 B', { exact: true })).toBeVisible();
  await expect(largest.getByRole('listitem').first()).toContainText('reintento.txt');
  await expect(quota.getByText(/^8 MB de /)).toBeVisible();
  await navigation.getByRole('link', { name: 'Enlaces compartidos' }).click();
  const status = page.getByLabel('Estado del enlace');
  await status.selectOption('exhausted');
  const shared = page.getByRole('article').filter({ hasText: 'renombrado.txt' });
  await expect(shared).toContainText('Descarga permitida');
  await shared.getByRole('button', { name: 'Revocar' }).click();
  await shared.getByRole('button', { name: 'Cancelar' }).click();
  await shared.getByRole('button', { name: 'Revocar' }).click();
  await page.route('**/api/v1/shares/' + new URL(url).pathname.split('/').pop(), route =>
    route.fulfill({ status: 503, json: { message: 'Error de prueba' } }), { times: 1 });
  await shared.getByRole('button', { name: 'Revocar enlace' }).click();
  await expect(shared.getByRole('alert')).toBeVisible();
  await shared.getByRole('button', { name: 'Revocar enlace' }).click();
  await expect(page.getByText('No hay enlaces con este estado.')).toBeVisible();
  await status.selectOption('revoked');
  await expect(shared).toContainText('Revocado');
  await test.step('revoca en lote y retira el contenido de la vista del invitado', async () => {
    const links = await page.request.get('/api/v1/shares/page?status=revoked');
    const { entryId } = (await links.json()).items[0];
    const created = await page.request.post('/api/v1/shares', {
      headers: { 'X-Nuvex-Request': '1' }, data: { entryId, allowDownload: true },
    });
    expect(created.status()).toBe(201);
    const link = await created.json();
    const visitor = await browser.newContext();
    try {
      const guest = await visitor.newPage();
      await guest.goto(new URL(link.path, page.url()).href);
      await guest.getByLabel('Código de invitado').fill(link.code);
      await guest.getByRole('button', { name: 'Abrir enlace' }).click();
      await expect(guest.getByRole('heading', { name: 'renombrado.txt' })).toBeVisible();
      await page.getByRole('button', { name: 'Revocar todos los enlaces' }).click();
      await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await expect(shared).toHaveCount(2);
      await guest.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
      await expect(guest.getByLabel('Código de invitado')).toBeVisible({ timeout: 10000 });
      await expect(guest.getByText('renombrado.txt')).toHaveCount(0);
      await expect(guest.getByRole('link', { name: 'Descargar' })).toHaveCount(0);
    } finally { await visitor.close(); }
  });
  await storageButton.click();
  const report = await page.request.get('/api/v1/storage/overview');
  expect(report.ok()).toBe(true);
  if ((await report.json()).volume) await expect(volume.getByText(/ libres$/)).toBeVisible();
  else await expect(volume.getByText(/medición reciente/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('almacenamiento.png') });

  await navigation.getByRole('link', { name: 'Mis archivos', exact: true }).click();
  await page.locator('.workspace-heading').getByRole('link', { name: 'Mis archivos', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Seleccionar Documentos' }).check();
  await page.getByRole('button', { name: 'Mover a papelera' }).click();
  await storageButton.click();
  await expect(trash.getByText('8 MB', { exact: true })).toBeVisible();
  await expect(largest.getByText('Todavía no hay archivos fuera de la papelera.')).toBeVisible();
  await expect(quota.getByText(/^8 MB de /)).toBeVisible();
  await page.goto(nestedUrl);
  await expect(page.getByRole('heading', { name: 'Carpeta no disponible' })).toBeVisible();

  await test.step('conserva búsqueda, filtros y orden al abrir una ubicación', async () => {
    const folder = async (name: string, parentId = '') => {
      const result = await page.request.post('/api/v1/folders', {
        headers: { 'X-Nuvex-Request': '1' }, data: { name, parentId },
      });
      expect(result.status()).toBe(201);
      return (await result.json()).id as string;
    };
    const parent = await folder('Archivo de proyectos');
    for (const name of ['Serie A', 'Serie B', 'Serie C']) await folder(name, parent);
    await page.goto('/drive');
    const search = page.getByRole('searchbox');
    await expect(search).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(search).toBeFocused();
    await search.fill('Serie');
    await expect(page.getByRole('article')).toHaveCount(3);
    const mobile = info.project.name === 'mobile';
    if (mobile) await page.getByRole('button', { name: 'Filtros' }).click();
    await page.getByRole('combobox', { name: 'Filtrar por tipo' }).selectOption('folder');
    await page.getByLabel('Filtrar por fecha').selectOption('week');
    await page.getByLabel('Filtrar por tamaño').selectOption('small');
    await page.getByLabel('Orden de archivos').selectOption('recent');
    if (mobile) {
      await page.screenshot({ path: info.outputPath('filtros.png') });
      await page.getByRole('button', { name: 'Ver resultados' }).click();
    }
    await expect(page).toHaveURL(/sort=recent/);
    const results = page.url();
    await page.reload();
    await expect(search).toHaveValue('Serie');
    await expect(page.getByRole('article')).toHaveCount(3);
    await page.screenshot({ path: info.outputPath('resultados.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('link', { name: 'Archivo de proyectos' }).first().click();
    await expect(page.getByRole('heading', { name: 'Archivo de proyectos' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(results);
    await expect(search).toHaveValue('Serie');
    const rows = page.getByRole('article');
    await expect(rows).toHaveCount(3);
    const entry = rows.first().locator('.entry-button');
    if (mobile) {
      await entry.scrollIntoViewIfNeeded();
      const rect = await entry.boundingBox();
      if (!rect) throw new Error('No se encontró la carpeta');
      const session = await page.context().newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: rect.x + 12, y: rect.y + 12 }] });
      await expect(page.getByRole('menu')).toBeVisible();
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
    } else await entry.click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await rows.first().getByRole('checkbox').check();
    if (mobile) await page.getByRole('button', { name: /Seleccionar tod/ }).click();
    else await rows.last().getByRole('checkbox').click({ modifiers: ['Shift'] });
    await expect(page.getByText('3 seleccionados')).toBeVisible();
    const batch = (action: string) => page.waitForResponse(response =>
      response.url().endsWith('/entries/batch') && response.request().postDataJSON().action === action);
    const trash = batch('trash');
    await page.getByRole('button', { name: 'Mover a papelera' }).click();
    expect((await (await trash).json()).items).toHaveLength(3);
    await expect(page.getByRole('heading', { name: 'Sin resultados' })).toBeVisible();
    const restore = batch('restore');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    expect((await (await restore).json()).items).toHaveLength(3);
    await expect(rows).toHaveCount(3);
    if (mobile) await page.setViewportSize({ width: 320, height: 650 });
    await page.getByRole('button', { name: 'Vista de cuadrícula' }).click();
    await expect(page.locator('.grid-view .result-location')).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Vista de lista' }).click();
    if (mobile) await page.getByRole('button', { name: /Filtros/ }).click();
    await page.getByRole('button', { name: 'Limpiar filtros' }).click();
    if (mobile) await page.getByRole('button', { name: 'Ver resultados' }).click();
    await expect(page).toHaveURL(/\/drive\?q=Serie&sort=recent$/);
    const prompts: unknown[] = [];
    await page.route('**/api/v1/imports/deepseek', route => route.fulfill({ json: { configured: true } }));
    await page.route('**/api/v1/imports/deepseek/filters', route => {
      prompts.push(route.request().postDataJSON());
      return route.fulfill({ json: { q: 'proyectos', type: 'folder', date: 'week', size: '', sort: 'name' } });
    });
    await page.getByRole('button', { name: 'Buscar con DeepSeek' }).click();
    const prompt = 'Carpetas con proyectos de la última semana';
    await page.getByLabel('¿Qué quieres encontrar?').fill(prompt);
    expect(prompts).toHaveLength(0);
    await page.getByRole('button', { name: 'Enviar a DeepSeek' }).click();
    await expect(page.getByText('Filtros sugeridos')).toBeVisible();
    expect(prompts).toEqual([{ prompt, confirmed: true }]);
    await expect(page).toHaveURL(/q=Serie/);
    await page.screenshot({ path: info.outputPath('busqueda.png') });
    await page.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page).toHaveURL(/q=proyectos/);
    await expect(page.locator('.entries article')).toHaveCount(1);
    await expect(page.locator('.entries article')).toContainText('Archivo de proyectos');
    await expect(page.getByRole('searchbox', { name: 'Buscar archivos por nombre' })).toHaveValue('proyectos');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
