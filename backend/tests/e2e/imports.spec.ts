import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { hash } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';

const owner = { username: 'pw-' + randomUUID().slice(0, 12), password: 'nuvex import test password' };
let existingFolderId = '';

test.beforeAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const database = createDatabase();
  try {
    const row = await database.owner.create({ data: { username: owner.username, passwordHash: await hash(owner.password) } });
    const folder = await database.entry.create({ data: { ownerId: row.id, name: 'Existente', kind: 'folder' } });
    existingFolderId = folder.id;
  }
  finally { await database.$disconnect(); }
});

test.afterAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const database = createDatabase();
  try {
    const row = await database.owner.findUnique({ where: { username: owner.username } });
    if (!row) return;
    await database.importItem.deleteMany({ where: { ownerId: row.id } });
    await database.audit.deleteMany({ where: { ownerId: row.id } });
    await database.entry.deleteMany({ where: { ownerId: row.id } });
    await database.session.deleteMany({ where: { ownerId: row.id } });
    await database.owner.delete({ where: { id: row.id } });
  } finally { await database.$disconnect(); }
});

test('elige o crea una carpeta y conserva el destino sin descargar enlaces', async ({ page }, info) => {
  await page.goto('/');
  await page.getByLabel('Usuario', { exact: true }).fill(owner.username);
  await page.getByLabel('Contraseña', { exact: true }).fill(owner.password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Configura tu autenticador' })).toBeVisible();
  const secret = await page.locator('.setup code').textContent();
  await page.getByLabel('Código de verificación').fill(new TOTP({ secret: Secret.fromBase32(secret!) }).generate());
  await page.getByRole('button', { name: 'Verificar y entrar' }).click();
  await page.getByRole('button', { name: 'Abrir mi drive' }).click();
  await page.getByRole('navigation', { name: 'Drive' }).getByRole('link', { name: 'Importar JSON' }).click();

  await page.locator('.import-folder-row').filter({ hasText: 'Existente' }).click();
  await page.getByRole('button', { name: 'Usar esta carpeta' }).click();
  await expect(page.locator('.import-selected-destination')).toHaveText('Existente');

  const url = 'https://example.invalid/synthetic.txt';
  const submitted: { parentId: string; items: { url: string; name?: string }[] }[] = [];
  await page.route('**/api/v1/imports', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    submitted.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ items: [] }) });
  });
  await page.getByLabel('Contenido JSON').fill(JSON.stringify({ download: url }));
  await page.getByRole('button', { name: 'Buscar enlaces' }).click();
  await expect(page.getByText(url, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('imports.png'), fullPage: true });
  await page.getByRole('button', { name: 'Guardar 1 archivo' }).click();
  await expect(page.getByRole('button', { name: 'Guardar 1 archivo' })).toHaveCount(0);

  await page.locator('.import-folder-path').getByRole('button', { name: 'Mis archivos' }).click();
  await page.getByLabel('Crear carpeta aquí').fill('Archivos importados');
  await page.getByRole('button', { name: 'Crear', exact: true }).click();
  await expect(page.locator('.import-selected-destination')).toHaveText('Archivos importados');
  await page.getByRole('button', { name: 'Buscar enlaces' }).click();
  await expect(page.getByText(url, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Guardar 1 archivo' }).click();
  await expect(page.getByRole('button', { name: 'Guardar 1 archivo' })).toHaveCount(0);

  const { createDatabase } = await import('../../dist/prisma/client.js');
  const database = createDatabase();
  try {
    const record = await database.owner.findUniqueOrThrow({ where: { username: owner.username } });
    const folder = await database.entry.findFirstOrThrow({ where: { ownerId: record.id, name: 'Archivos importados', kind: 'folder' } });
    expect(submitted).toEqual([
      { parentId: existingFolderId, items: [{ url }] },
      { parentId: folder.id, items: [{ url }] },
    ]);
  } finally { await database.$disconnect(); }
});
