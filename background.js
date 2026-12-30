// Shared background worker (identical copy in youtube-mp4 and youtube-mp3; app.js differs).
import { APP } from './app.js';
import { audioFormatOf, buildFilename, getVideoInfo, pickAudio, pickVideo, videoIdFromUrl } from './yt-core.js';

// YouTube's servers expect requests from youtube.com. This only touches this extension's own
// requests (tabId -1), never your tabs.
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [1],
  addRules: [{
    id: 1,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'origin', operation: 'set', value: 'https://www.youtube.com' },
        { header: 'referer', operation: 'set', value: 'https://www.youtube.com/' },
      ],
    },
    condition: { requestDomains: ['youtube.com', 'googlevideo.com'], tabIds: [-1] },
  }],
}).catch((e) => console.warn('header rule', e));

export async function getSettings() {
  const stored = await chrome.storage.sync.get('settings');
  return { ...APP.defaults, ...(stored.settings || {}) };
}

// --- state -------------------------------------------------------------------------------------
let jobs = [];
const ports = new Set();
const pending = new Map(); // jobId -> { resolve, reject, lastSeen }
const infoCache = new Map(); // videoId -> { info, at }
let running = false;

const ready = chrome.storage.session.get('jobs').then((s) => {
  jobs = s.jobs || [];
  for (const j of jobs) if (['fetching', 'downloading', 'converting'].includes(j.status)) Object.assign(j, { status: 'error', error: 'Interrupted. Press Retry.' });
});
let persistTimer;
function changed() {
  for (const p of ports) { try { p.postMessage({ type: 'state', jobs }); } catch (_) { /* closed */ } }
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => chrome.storage.session.set({ jobs }), 300);
}
const patch = (job, f) => { Object.assign(job, f); changed(); };

async function info(videoId, fresh = false, sourceUrl = '') {
  const hit = infoCache.get(videoId);
  // Stream links expire after a few hours; re-read after 20 minutes to be safe.
  let value = !fresh && hit && Date.now() - hit.at < 20 * 60 * 1000 ? hit.info : null;
  if (!value) {
    value = await getVideoInfo(videoId, sourceUrl);
    infoCache.set(videoId, { info: value, at: Date.now() });
  }
  if (sourceUrl.includes('/shorts/')) value.isShort = true;
  return value;
}

// What the popup needs (no stream links).
function summary(i) {
  const strip = (f) => { const { url, ...rest } = f; return rest; };
  return { id: i.id, title: i.title, channel: i.channel, seconds: i.seconds, date: i.date, thumbnail: i.thumbnail, isShort: i.isShort, video: i.video.map(strip), audio: i.audio.map(strip) };
}

// --- offscreen converter ---------------------------------------------------------------------
let creating = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  creating = creating || chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['BLOBS'], justification: 'Download YouTube streams and build the media file.' }).finally(() => { creating = null; });
  await creating;
}
async function toOffscreen(msg) {
  for (let i = 0; i < 25; i++) {
    try { return await chrome.runtime.sendMessage({ to: 'offscreen', ...msg }); } catch (e) {
      if (!/Receiving end does not exist/i.test(String(e && e.message))) throw e;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error('The converter did not start.');
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.to !== 'bg') return;
  const w = pending.get(msg.jobId);
  const job = jobs.find((j) => j.id === msg.jobId);
  if (w) w.lastSeen = Date.now();
  if (msg.type === 'progress' && job && !['cancelled', 'error', 'done'].includes(job.status)) patch(job, { status: msg.phase, progress: msg.progress, detail: msg.detail || null });
  else if (msg.type === 'done' && w) w.resolve(msg);
  else if (msg.type === 'failed' && w) w.reject(new Error(msg.error));
});

// --- the queue ---------------------------------------------------------------------------------
async function runQueue() {
  await ready;
  if (running) return;
  running = true;
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  try {
    let job;
    while ((job = jobs.find((j) => j.status === 'queued'))) await runJob(job);
  } finally {
    clearInterval(keepAlive);
    running = false;
  }
}

function plan(i, choice, settings) {
  if (APP.kind === 'mp4') {
    const container = choice.container || settings.container || 'mp4';
    const video = pickVideo(i, { maxHeight: choice.quality, codecMode: choice.codec, prefer60: settings.prefer60, container });
    const wantAudio = container === 'webm' ? 'opus' : container === 'mov' ? 'aac' : settings.audio;
    const audio = pickAudio(i, wantAudio, container);
    if (!video || !audio) throw new Error('This video has no downloadable video or audio stream.');
    const quality = `${video.p}p${video.fps > 30 ? video.fps : ''}`;
    return { kind: 'video', format: container, video, audio, quality, ext: container, label: `${container.toUpperCase()} ${quality} ${video.codec.toUpperCase()} + ${audio.codec.toUpperCase()}` };
  }
  const format = audioFormatOf(choice, settings);
  const prefer = { m4a: 'aac', opus: 'opus' }[format] || 'best';
  const audio = pickAudio(i, prefer);
  if (!audio) throw new Error('This video has no downloadable audio stream.');
  if (format === 'opus' && audio.codec !== 'opus') throw new Error('YouTube has no Opus audio for this video. Pick another format.');
  if (format === 'm4a' && audio.codec !== 'aac') throw new Error('YouTube has no AAC audio for this video. Pick another format.');
  const bitrate = Number(choice.bitrate && choice.bitrate !== 'm4a' ? choice.bitrate : settings.bitrate) || 320000;
  const kbps = Math.round(audio.bitrate / 1000);
  const plans = {
    mp3: { quality: `${bitrate / 1000}kbps`, label: `MP3 ${bitrate / 1000} kbps` },
    m4a: { quality: 'original', label: `M4A (original ${kbps} kbps AAC)` },
    opus: { quality: 'original', label: `Opus (original ${kbps} kbps)` },
    wav: { quality: 'lossless', label: 'WAV (uncompressed)' },
    flac: { quality: 'lossless', label: 'FLAC (lossless)' },
  };
  return { kind: 'audio', format, audio, bitrate, ext: format, ...plans[format] };
}

async function runJob(job) {
  try {
    patch(job, { status: 'fetching', progress: 0, error: null });
    const settings = await getSettings();
    const i = await info(job.videoId, job.attempts > 0, job.sourceUrl || '');
    const p = plan(i, job.choice, settings);
    const filename = buildFilename(settings.pattern, settings.folder, i, { quality: p.quality }, p.ext, { removeHashtags: settings.removeHashtags !== false, shortsFolder: settings.shortsFolder || '' });
    patch(job, { title: i.title, label: p.label, filename });

    await ensureOffscreen();
    const result = await new Promise((resolve, reject) => {
      const w = { resolve, reject, lastSeen: Date.now() };
      pending.set(job.id, w);
      const dog = setInterval(() => { if (Date.now() - w.lastSeen > 90000) reject(new Error('The converter stopped responding. Press Retry.')); }, 5000);
      w.stop = () => clearInterval(dog);
      toOffscreen({
        type: 'run',
        jobId: job.id,
        job: {
          kind: p.kind,
          format: p.format,
          video: p.video ? { url: p.video.url, size: p.video.size } : null,
          audio: { url: p.audio.url, size: p.audio.size },
          bitrate: p.bitrate,
          tags: settings.tags !== false,
          cover: settings.cover !== false,
          album: settings.album === 'channel' ? i.channel : settings.album === 'youtube' ? 'YouTube' : null,
          info: { id: i.id, title: i.title, channel: i.channel, date: i.date, thumbnail: i.thumbnail },
        },
      }).catch(reject);
    }).finally(() => { const w = pending.get(job.id); if (w) w.stop(); pending.delete(job.id); });

    patch(job, { status: 'saving', progress: 1 });
    const downloadId = await chrome.downloads.download({ url: result.blobUrl, filename, saveAs: !!settings.saveAs, conflictAction: 'uniquify' });
    patch(job, { downloadId, size: result.size });
  } catch (e) {
    const msg = String(e && e.message || e);
    if (job.status === 'cancelled' || /cancel/i.test(msg)) patch(job, { status: 'cancelled', error: null });
    else patch(job, { status: 'error', error: msg, attempts: (job.attempts || 0) + 1 });
  }
}

chrome.downloads.onChanged.addListener((d) => {
  const job = jobs.find((j) => j.downloadId === d.id);
  if (!job || !d.state) return;
  if (d.state.current === 'complete') patch(job, { status: 'done' });
  if (d.state.current === 'interrupted') patch(job, { status: 'error', error: d.error && d.error.current === 'USER_CANCELED' ? 'Save cancelled' : `Saving failed (${d.error ? d.error.current : 'interrupted'})` });
  if (d.state.current !== 'in_progress') toOffscreen({ type: 'cleanup', jobId: job.id }).catch(() => {});
});

// --- popup ---------------------------------------------------------------------------------------
let seq = Date.now();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'popup') return;
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  ready.then(changed);
  port.onMessage.addListener(async (msg) => {
    await ready;
    if (msg.type === 'info') {
      const videoId = videoIdFromUrl(msg.url);
      if (!videoId) { port.postMessage({ type: 'info', error: 'not_video' }); return; }
      try {
        port.postMessage({ type: 'info', info: summary(await info(videoId, false, msg.url)), settings: await getSettings(), sourceUrl: msg.url });
      } catch (e) {
        port.postMessage({ type: 'info', error: String(e && e.message || e) });
      }
    } else if (msg.type === 'download') {
      jobs.unshift({ id: `j${(seq++).toString(36)}`, videoId: msg.videoId, sourceUrl: msg.sourceUrl || '', title: msg.title, choice: msg.choice, status: 'queued', progress: 0 });
      changed();
      runQueue();
    } else if (msg.type === 'cancel') {
      const job = jobs.find((j) => j.id === msg.jobId);
      if (!job) return;
      if (job.status === 'queued') patch(job, { status: 'cancelled' });
      else if (['fetching', 'downloading', 'converting'].includes(job.status)) {
        patch(job, { status: 'cancelled' });
        toOffscreen({ type: 'cancel', jobId: job.id }).catch(() => {});
        const w = pending.get(job.id);
        if (w) w.reject(new Error('cancelled'));
      }
    } else if (msg.type === 'retry') {
      const job = jobs.find((j) => j.id === msg.jobId);
      if (job && ['error', 'cancelled'].includes(job.status)) { patch(job, { status: 'queued', error: null, progress: 0 }); runQueue(); }
    } else if (msg.type === 'clear') {
      jobs = jobs.filter((j) => !['done', 'error', 'cancelled'].includes(j.status));
      changed();
    }
  });
});

ready.then(() => { if (jobs.some((j) => j.status === 'queued')) runQueue(); });
