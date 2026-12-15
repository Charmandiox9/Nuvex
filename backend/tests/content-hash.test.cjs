const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');
const { contentHash } = require('../dist/src/storage/content-hash');

test('la huella coincide con el navegador aunque los bloques lleguen fragmentados', async () => {
  const first = Buffer.alloc(8 * 1024 * 1024, 97);
  const last = Buffer.from('final');
  for (const parts of [[], [first], [first, last]]) {
    const file = Buffer.concat(parts);
    const digests = parts.map(part => Array.from(createHash('sha256').update(part).digest()));
    const expected = createHash('sha256').update(JSON.stringify([file.length, digests])).digest('hex');
    const body = Readable.from([file.subarray(0, 123), file.subarray(123)]);
    await expect(contentHash(body, file.length)).resolves.toBe(expected);
  }
});

test('rechaza originales incompletos o más largos de lo esperado', async () => {
  for (const size of [1, 3]) {
    await expect(contentHash(Readable.from([Buffer.alloc(2)]), size)).rejects.toThrow();
  }
});
