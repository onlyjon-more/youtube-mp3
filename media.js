// Shared media pipeline (identical copy in youtube-mp4 and youtube-mp3).
// Downloads YouTube streams in byte ranges and builds the final file with Mediabunny: an MP4 that
// combines the video and audio streams as-is (no quality loss), or an MP3/M4A from the audio.
import {
  ALL_FORMATS,
  Conversion,
  FlacOutputFormat,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  WavOutputFormat,
  WebMOutputFormat,
} from './lib/mediabunny.min.mjs';

const VIDEO_FORMATS = {
  mp4: () => new Mp4OutputFormat({ fastStart: false }),
  mkv: () => new MkvOutputFormat(),
  webm: () => new WebMOutputFormat(),
  mov: () => new MovOutputFormat({ fastStart: false }),
};

const CHUNK = 8 * 1024 * 1024; // YouTube serves big files reliably in ~8 MB pieces

// Downloads `url` into write(position, bytes). Retries each piece a few times.
export async function downloadStream(url, size, write, { onBytes, isCancelled }) {
  let total = size;
  if (!total) {
    const probe = await fetch(url, { headers: { range: 'bytes=0-0' } });
    const m = (probe.headers.get('content-range') || '').match(/\/(\d+)$/);
    total = m ? Number(m[1]) : 0;
    if (!total) throw new Error('Could not tell how big the stream is.');
  }
  for (let start = 0; start < total; start += CHUNK) {
    const end = Math.min(total, start + CHUNK) - 1;
    let bytes = null;
    for (let attempt = 0; attempt < 4 && !bytes; attempt++) {
      if (isCancelled()) throw new Error('cancelled');
      try {
        const res = await fetch(url, { headers: { range: `bytes=${start}-${end}` } });
        if (res.status === 403) throw Object.assign(new Error('YouTube refused the stream (403). Try again; if it keeps failing, YouTube may have changed something.'), { fatal: attempt >= 1 });
        if (!res.ok) throw new Error(`YouTube answered HTTP ${res.status}`);
        bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length !== end - start + 1) throw new Error(`Got ${bytes.length} of ${end - start + 1} bytes`);
      } catch (e) {
        bytes = null;
        if (e.fatal || attempt === 3) throw e;
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
    await write(start, bytes);
    onBytes(bytes.length);
  }
  return total;
}

function input(source) {
  return new Input({ source, formats: ALL_FORMATS });
}

// One video file (mp4 | mkv | webm | mov) from a video-only and an audio-only stream, copied
// without re-encoding.
export async function muxVideo({ container = 'mp4', videoSource, audioSource, target, tags, onProgress, onConversion }) {
  const vIn = input(videoSource);
  const aIn = input(audioSource);
  const output = new Output({ format: (VIDEO_FORMATS[container] || VIDEO_FORMATS.mp4)(), target });
  const v = await Conversion.init({ input: vIn, output, composable: true, audio: { discard: true }, showWarnings: false });
  const a = await Conversion.init({ input: aIn, output, composable: true, video: { discard: true }, showWarnings: false });
  for (const c of [v, a]) {
    if (!c.isValid) throw new Error(`Can't combine these streams (${c.discardedTracks.map((d) => d.reason).join(', ')}).`);
  }
  onConversion && onConversion([v, a]);
  if (tags) output.setMetadataTags(tags);
  let pv = 0;
  let pa = 0;
  v.onProgress = (p) => { pv = p; onProgress && onProgress((pv + pa) / 2); };
  a.onProgress = (p) => { pa = p; onProgress && onProgress((pv + pa) / 2); };
  await output.start();
  await Promise.all([v.execute(), a.execute()]);
  await output.finalize();
}

// Audio file from an audio stream:
//   mp3  re-encoded at `bitrate` (bits/s)       m4a   YouTube's AAC copied as-is
//   opus YouTube's Opus copied as-is (.opus)    wav   uncompressed 16-bit PCM
//   flac lossless compression of the decoded audio
const AUDIO_FORMATS = {
  mp3: { format: () => new Mp3OutputFormat(), audio: (b) => ({ codec: 'mp3', bitrate: b, forceTranscode: true }) },
  m4a: { format: () => new Mp4OutputFormat({ fastStart: 'in-memory' }), audio: () => ({}) },
  opus: { format: () => new OggOutputFormat(), audio: () => ({}) },
  wav: { format: () => new WavOutputFormat(), audio: () => ({ codec: 'pcm-s16', forceTranscode: true }) },
  flac: { format: () => new FlacOutputFormat(), audio: () => ({ codec: 'flac', forceTranscode: true }) },
};
export async function convertAudio({ audioSource, target, format, bitrate, tags, onProgress, onConversion }) {
  const spec = AUDIO_FORMATS[format] || AUDIO_FORMATS.mp3;
  const aIn = input(audioSource);
  const output = new Output({ format: spec.format(), target });
  const conversion = await Conversion.init({
    input: aIn,
    output,
    video: { discard: true },
    audio: spec.audio(bitrate),
    tags: tags || undefined,
    showWarnings: false,
  });
  if (!conversion.isValid) {
    throw new Error(`Can't convert this audio (${conversion.discardedTracks.map((d) => d.reason).join(', ')}).`);
  }
  onConversion && onConversion([conversion]);
  conversion.onProgress = (p) => onProgress && onProgress(p);
  await conversion.execute();
}

// Cover image for tags. YouTube thumbnails are JPEG; fall back to the always-present hqdefault.
export async function fetchCover(info) {
  for (const url of [info.thumbnail, `https://i.ytimg.com/vi/${info.id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg`]) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const type = res.headers.get('content-type') || 'image/jpeg';
      if (!/jpe?g|png/i.test(type)) continue;
      return { data: new Uint8Array(await res.arrayBuffer()), mimeType: type.split(';')[0], kind: 'coverFront' };
    } catch (_) { /* try next */ }
  }
  return null;
}

export function makeTags(info, { cover, album } = {}) {
  const tags = { title: info.title, artist: info.channel, comment: `https://www.youtube.com/watch?v=${info.id}` };
  if (album) tags.album = album;
  if (info.date) { const d = new Date(info.date); if (!isNaN(d)) tags.date = d; }
  if (cover) tags.images = [cover];
  return tags;
}
