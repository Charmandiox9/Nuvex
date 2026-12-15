import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { test, expect } from '@playwright/test';
import { hash } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';
import sharp from 'sharp';

const input = { username: 'lb-' + randomUUID().slice(0, 12), password: 'nuvex playwright lightbox password' };

test.beforeAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const { Storage } = await import('../../dist/src/storage/storage.js');
  const db = createDatabase();
  const storage = new Storage();
  try {
    const owner = await db.owner.create({ data: { username: input.username, passwordHash: await hash(input.password) } });
    const colors = ['#66aa88', '#aa8866'];
    const names = ['dos.png', 'uno.png'];
    for (let index = 0; index < names.length; index += 1) {
      const buffer = await sharp({ create: { width: 40, height: 30, channels: 3, background: colors[index] } }).webp().toBuffer();
      const key = 'media/' + randomUUID() + '/preview.webp';
      await storage.put(key, buffer, buffer.length);
      await db.entry.create({ data: {
        ownerId: owner.id, parentId: '', name: names[index], kind: 'file', mime: 'image/png', size: BigInt(buffer.length),
        objectKey: key, previewKey: key, posterKey: key, mediaStatus: 'ready',
      } });
    }
    const video = execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=32x24:r=1:d=1',
      '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-crf', '40', '-b:v', '0', '-f', 'webm', '-',
    ], { maxBuffer: 4 * 1024 * 1024 });
    const videoPath = 'media/' + randomUUID();
    const videoKey = videoPath + '/sample.webm';
    const posterKey = videoPath + '/poster.webp';
    const poster = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#222222' } }).webp().toBuffer();
    await storage.put(videoKey, video, video.length);
    await storage.put(posterKey, poster, poster.length);
    await db.entry.create({ data: {
      ownerId: owner.id, parentId: '', name: 'video.webm', kind: 'file', mime: 'video/webm', size: BigInt(video.length),
      objectKey: videoKey, videoKey, posterKey, mediaStatus: 'ready',
    } });
  } finally { await db.$disconnect(); }
});

test.afterAll(async () => {
  const { createDatabase } = await import('../../dist/prisma/client.js');
  const { Storage } = await import('../../dist/src/storage/storage.js');
  const db = createDatabase();
  const storage = new Storage();
  try {
    const owner = await db.owner.findUnique({ where: { username: input.username } });
    if (!owner) return;
    const entries = await db.entry.findMany({ where: { ownerId: owner.id } });
    const keys = entries.flatMap((row) => [row.objectKey, row.previewKey, row.posterKey]).filter((key): key is string => Boolean(key));
    await Promise.allSettled(keys.map((key) => storage.delete(key)));
    await db.audit.deleteMany({ where: { ownerId: owner.id } });
    await db.upload.deleteMany({ where: { ownerId: owner.id } });
    await db.entry.deleteMany({ where: { ownerId: owner.id } });
    await db.session.deleteMany({ where: { ownerId: owner.id } });
    await db.owner.delete({ where: { id: owner.id } });
  } finally { await db.$disconnect(); }
});

test('abre el visor, navega con el teclado y cierra', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Usuario', { exact: true }).fill(input.username);
  await page.getByLabel('Contraseña', { exact: true }).fill(input.password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Configura tu autenticador' })).toBeVisible();
  const key = await page.locator('.setup code').textContent();
  await page.getByLabel('Código de verificación').fill(new TOTP({ secret: Secret.fromBase32(key!) }).generate());
  await page.getByRole('button', { name: 'Verificar y entrar' }).click();
  await page.getByRole('button', { name: 'Abrir mi drive' }).click();

  await page.getByRole('link', { name: 'Galería', exact: true }).click();
  await expect(page).toHaveURL(/\/drive\/gallery$/);
  await expect(page.locator('.file-thumb')).toHaveCount(3);
  const sort = page.getByLabel('Orden de archivos');
  if (await sort.isVisible()) await sort.selectOption('name');
  else {
    await page.getByRole('button', { name: 'Filtros' }).click();
    await page.getByLabel('Orden de archivos').selectOption('name');
    await page.getByRole('button', { name: 'Ver resultados' }).click();
  }
  await page.getByRole('button', { name: 'Imágenes', exact: true }).click();
  await expect(page.locator('.file-thumb')).toHaveCount(2);
  await page.getByRole('button', { name: 'Vista de lista' }).click();
  await expect(page.locator('.entries.list-view')).toBeVisible();
  await page.getByRole('button', { name: 'Vista de cuadrícula' }).click();
  await expect(page.locator('.entries.grid-view')).toBeVisible();
  await expect(page.locator('.file-thumb')).toHaveCount(2);
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).resolves.toBe(true);
  await page.screenshot({ path: test.info().outputPath('gallery.png'), fullPage: true });
  const firstImage = page.getByRole('button', { name: /dos\.png/ });
  await firstImage.click();
  await expect(page.locator('.lightbox')).toBeVisible();
  await expect(page.locator('.lightbox-title')).toHaveText('dos.png');
  await expect(page.getByText('1 de 2', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ampliar' }).click();
  await expect(page.getByRole('button', { name: 'Restablecer zoom' })).toHaveText('125%');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.lightbox-title')).toHaveText('uno.png');
  await expect(page.getByRole('button', { name: 'Restablecer zoom' })).toHaveText('100%');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.lightbox-title')).toHaveText('uno.png');
  await page.keyboard.press('Escape');
  await expect(page.locator('.lightbox')).toHaveCount(0);
  await expect(firstImage).toBeFocused();
  await page.getByRole('button', { name: 'Videos', exact: true }).click();
  await expect(page.getByRole('button', { name: /video\.webm/ })).toBeVisible();
  await page.getByRole('button', { name: /video\.webm/ }).click();
  const videoElement = page.locator('.lightbox video');
  await expect(videoElement).toBeVisible();
  await expect.poll(() => videoElement.evaluate(element => element.readyState)).toBeGreaterThan(0);
  await page.getByLabel('Velocidad').selectOption('1.5');
  await expect(videoElement).toHaveJSProperty('playbackRate', 1.5);
  const played = await videoElement.evaluate(async element => {
    try { await element.play(); return !element.paused; }
    catch { return false; }
  });
  if (played) await expect.poll(() => videoElement.evaluate(element => !element.paused || element.ended)).toBe(true);
});
