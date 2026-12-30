// Shared converter (identical copy in youtube-mp4 and youtube-mp3). Downloads the streams into the
// extension's private disk storage (OPFS, not memory), builds the file, hands back a blob URL.
import { StreamTarget, BlobSource } from './lib/mediabunny.min.mjs';
import { convertAudio, downloadStream, fetchCover, makeTags, muxVideo } from './media.js';

const DIR = 'yt-work';
const jobs = new Map(); // jobId -> { cancelled, conversions, blobUrl }
const send = (m) => chrome.runtime.sendMessage({ to: 'bg', ...m }).catch(() => {});

async function folder() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
}
async function removeJobFiles(jobId) {
  const dir = await folder();
  for (const n of ['v', 'a', 'out']) { try { await dir.removeEntry(`${jobId}-${n}`); } catch (_) { /* gone */ } }
}
// A new document means no old blob URL is alive: clear leftovers.
const cleaned = navigator.storage.getDirectory().then((r) => r.removeEntry(DIR, { recursive: true })).catch(() => {});

// MP3 (LAME) and FLAC encoders ship only in the audio extension. Each runs in a worker loaded from
// the extension itself (inline workers are blocked in extensions).
const encoders = {};
function loadEncoder(format) {
  const pkg = { mp3: ['mp3-encoder', 'registerMp3Encoder'], flac: ['flac-encoder', 'registerFlacEncoder'] }[format];
  if (!pkg) return Promise.resolve();
  globalThis[Symbol.for(`@mediabunny/${pkg[0]}:workerUrl`)] = chrome.runtime.getURL(`lib/mediabunny-${pkg[0]}.worker.js`);
  encoders[format] = encoders[format] || import(`./lib/mediabunny-${pkg[0]}.min.mjs`).then((m) => m[pkg[1]]());
  return encoders[format];
}
const MIME = {
  mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
};
const ENCODED = new Set(['mp3', 'flac', 'wav']); // formats that re-encode (slower than copying)

async function toFile(dir, name, stream, entry, onBytes) {
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  try {
    await downloadStream(stream.url, stream.size, (position, data) => writable.write({ type: 'write', position, data }), { onBytes, isCancelled: () => entry.cancelled });
  } finally {
    await writable.close().catch(() => {});
  }
  return handle.getFile();
}

async function run(jobId, job) {
  await cleaned;
  const entry = { cancelled: false, conversions: [], blobUrl: null };
  jobs.set(jobId, entry);
  const dir = await folder();
  const isVideo = job.kind === 'video';
  // Share of the progress bar: downloading vs building the file (MP3 encoding takes longer).
  const dlShare = ENCODED.has(job.format) ? 0.5 : 0.9;
  const total = (job.video ? job.video.size : 0) + job.audio.size;
  let got = 0;
  let lastSent = 0;
  const report = (phase, progress, detail) => {
    const now = Date.now();
    if (now - lastSent < 300 && progress < 1) return;
    lastSent = now;
    send({ type: 'progress', jobId, phase, progress, detail });
  };
  const onBytes = (n) => {
    got += n;
    report('downloading', (got / Math.max(1, total)) * dlShare, `${(got / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`);
  };

  try {
    if (!isVideo) await loadEncoder(job.format);
    report('downloading', 0, 'Starting…');
    const [vFile, aFile, cover] = await Promise.all([
      isVideo ? toFile(dir, `${jobId}-v`, job.video, entry, onBytes) : null,
      toFile(dir, `${jobId}-a`, job.audio, entry, onBytes),
      job.cover ? fetchCover(job.info) : null,
    ]);
    if (entry.cancelled) throw new Error('cancelled');

    const outHandle = await dir.getFileHandle(`${jobId}-out`, { create: true });
    const outWritable = await outHandle.createWritable();
    const target = new StreamTarget(outWritable, { chunked: true });
    const tags = job.tags ? makeTags(job.info, { cover, album: job.album }) : (cover ? { images: [cover] } : null);
    const onProgress = (p) => report('converting', dlShare + p * (1 - dlShare), ENCODED.has(job.format) ? `Encoding ${job.format.toUpperCase()}…` : 'Building file…');
    const onConversion = (cs) => { entry.conversions = cs; };
    if (isVideo) {
      await muxVideo({ container: job.format, videoSource: new BlobSource(vFile), audioSource: new BlobSource(aFile), target, tags, onProgress, onConversion });
    } else {
      await convertAudio({ audioSource: new BlobSource(aFile), target, format: job.format, bitrate: job.bitrate, tags, onProgress, onConversion });
    }
    if (entry.cancelled) throw new Error('cancelled');
    // Label the file with its real type; without it Chrome guesses "text" and saves it as .txt.
    const mime = MIME[job.format] || 'application/octet-stream';
    const raw = await outHandle.getFile();
    const file = raw.slice(0, raw.size, mime); // still reads from disk, no copy in memory
    entry.blobUrl = URL.createObjectURL(file);
    // The source streams aren't needed any more.
    for (const n of ['v', 'a']) { try { await dir.removeEntry(`${jobId}-${n}`); } catch (_) { /* gone */ } }
    send({ type: 'done', jobId, blobUrl: entry.blobUrl, size: file.size });
  } catch (e) {
    jobs.delete(jobId);
    await removeJobFiles(jobId);
    send({ type: 'failed', jobId, error: entry.cancelled ? 'cancelled' : String(e && e.message || e) });
  }
}

chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (!msg || msg.to !== 'offscreen') return;
  if (msg.type === 'run') run(msg.jobId, msg.job);
  else if (msg.type === 'cancel') {
    const e = jobs.get(msg.jobId);
    if (e) { e.cancelled = true; for (const c of e.conversions) c.cancel().catch(() => {}); }
  } else if (msg.type === 'cleanup') {
    const e = jobs.get(msg.jobId);
    if (e && e.blobUrl) URL.revokeObjectURL(e.blobUrl);
    jobs.delete(msg.jobId);
    removeJobFiles(msg.jobId);
  }
  reply({ ok: true });
});
