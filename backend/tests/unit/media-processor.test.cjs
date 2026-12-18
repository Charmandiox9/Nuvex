const { isCompatibleVideo } = require('../../dist/src/worker/media.processor');

const mp4 = { format_name: 'mov,mp4,m4a,3gp,3g2,mj2' };
const webm = { format_name: 'matroska,webm' };

test('acepta mp4 con h264 y audio compatible o sin audio', () => {
  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [
      { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'aac' },
    ],
  })).toBe(true);

  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [{ codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' }],
  })).toBe(true);
});

test('acepta mp4 con av1 (8 y 10 bits) y audio aac, opus o mp3', () => {
  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [
      { codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'aac' },
    ],
  })).toBe(true);

  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [
      { codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p10le' },
      { codec_type: 'audio', codec_name: 'opus' },
    ],
  })).toBe(true);

  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [
      { codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'mp3' },
    ],
  })).toBe(true);
});

test('rechaza mp4 con codecs o formatos de pixel no compatibles', () => {
  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [{ codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p10le' }],
  })).toBe(false);

  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [{ codec_type: 'video', codec_name: 'hevc', pix_fmt: 'yuv420p' }],
  })).toBe(false);

  expect(isCompatibleVideo('video/mp4', {
    format: mp4,
    streams: [
      { codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'ac3' },
    ],
  })).toBe(false);

  expect(isCompatibleVideo('video/mp4', {
    format: webm,
    streams: [{ codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p' }],
  })).toBe(false);
});

test('mantiene compatibilidad de webm con vp8, vp9 y av1', () => {
  expect(isCompatibleVideo('video/webm', {
    format: webm,
    streams: [
      { codec_type: 'video', codec_name: 'av1', pix_fmt: 'yuv420p' },
      { codec_type: 'audio', codec_name: 'opus' },
    ],
  })).toBe(true);
});
