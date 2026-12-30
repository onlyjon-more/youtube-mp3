// Shared popup (identical copy in youtube-mp4 and youtube-mp3; app.js decides MP4 vs MP3).
import { APP } from './app.js';
import { audioFormatOf, pickAudio, pickVideo, qualities } from './yt-core.js';

const $ = (s) => document.querySelector(s);
const port = chrome.runtime.connect({ name: 'popup' });
let current = null; // { info, settings, sourceUrl }

applyAccent();
$('#app-name').textContent = APP.name;
document.title = APP.name;

function applyAccent() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.style.setProperty('--accent', dark ? APP.accentDark : APP.accent);
}

const fmtTime = (s) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
};
const fmtSize = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);

function message(text, isError) {
  const p = document.createElement('p');
  p.className = isError ? 'error' : 'muted';
  p.textContent = text;
  $('#video').replaceChildren(p);
  $('#choices').hidden = true;
}

function load(url) {
  message('Looking up the video…');
  port.postMessage({ type: 'info', url });
}

function select(label, id, options, value, full) {
  const wrap = document.createElement('label');
  if (full) wrap.className = 'full';
  wrap.append(label);
  const sel = document.createElement('select');
  sel.id = id;
  for (const [v, text] of options) sel.append(new Option(text, v, false, String(v) === String(value)));
  wrap.append(sel);
  sel.addEventListener('change', updatePlan);
  return wrap;
}

function renderVideo({ info, settings, sourceUrl }) {
  current = { info, settings, sourceUrl };
  const card = document.createElement('div');
  card.className = 'video';
  const img = document.createElement('img');
  img.src = `https://i.ytimg.com/vi/${info.id}/mqdefault.jpg`;
  img.alt = '';
  const text = document.createElement('div');
  const t = document.createElement('p'); t.className = 'title'; t.textContent = info.title;
  const m = document.createElement('p'); m.className = 'meta';
  m.textContent = [info.isShort ? 'Short' : null, info.channel, info.seconds ? fmtTime(info.seconds) : null, info.date || null].filter(Boolean).join(' · ');
  text.append(t, m);
  card.append(img, text);
  $('#video').replaceChildren(card);

  const fields = [];
  if (APP.kind === 'mp4') {
    const qs = qualities(info);
    const heights = [...new Set(qs.map((q) => q.height))];
    const opts = [['best', `Best available (${qs[0] ? qs[0].label : '?'})`], ...heights.map((h) => [h, `${h}p${h >= 2160 ? ' (4K)' : h >= 1440 ? ' (2K)' : h >= 1080 ? ' (Full HD)' : h >= 720 ? ' (HD)' : ''}`])];
    // Preselect the setting, or the highest quality at or below it.
    const pref = settings.quality === 'best' ? 'best' : (heights.find((h) => h <= Number(settings.quality)) || heights[heights.length - 1]);
    fields.push(select('Quality', 'q', opts, pref));
    fields.push(select('Format', 'codec', [['compatible', 'Most compatible (H.264)'], ['quality', 'Best quality (VP9/AV1)'], ['small', 'Smallest file (AV1)']], settings.codec));
    fields.push(select('File type', 'container', [['mp4', 'MP4 (plays everywhere)'], ['mkv', 'MKV'], ['webm', 'WebM'], ['mov', 'MOV (Apple / QuickTime)']], settings.container || 'mp4', true));
  } else {
    fields.push(select('Format', 'fmt', [['mp3', 'MP3'], ['m4a', 'M4A (original, no conversion)'], ['opus', 'Opus (original, no conversion)'], ['wav', 'WAV (uncompressed)'], ['flac', 'FLAC (lossless)']], audioFormatOf({}, settings)));
    fields.push(select('Quality', 'q', [['320000', '320 kbps (best)'], ['256000', '256 kbps'], ['192000', '192 kbps'], ['128000', '128 kbps (small)']], settings.bitrate === 'm4a' ? '320000' : settings.bitrate));
  }
  $('#fields').replaceChildren(...fields);
  $('#choices').hidden = false;
  updatePlan();
}

function choice() {
  if (APP.kind === 'mp4') return { quality: $('#q').value, codec: $('#codec').value, container: $('#container').value };
  return { format: $('#fmt').value, bitrate: $('#q').value };
}

function updatePlan() {
  if (!current) return;
  const { info, settings } = current;
  const c = choice();
  let text;
  if (APP.kind === 'mp4') {
    const container = c.container;
    const v = pickVideo(info, { maxHeight: c.quality, codecMode: c.codec, prefer60: settings.prefer60, container });
    const a = pickAudio(info, container === 'webm' ? 'opus' : container === 'mov' ? 'aac' : settings.audio, container);
    text = v && a ? `Saves ${container.toUpperCase()} · ${v.p}p${v.fps > 30 ? v.fps : ''} · ${v.codec.toUpperCase()} + ${a.codec.toUpperCase()} · about ${fmtSize(v.size + a.size)}` : 'No downloadable streams.';
    if (v && container === 'webm' && c.codec === 'compatible') text += ' (WebM can\'t hold H.264, so VP9/AV1 is used)';
    else if (v && container === 'mov' && info.video.some((x) => x.p > v.p)) text += ' (MOV uses H.264, which tops out here)';
    else if (v && c.codec === 'compatible' && v.codec === 'h264' && c.quality !== 'best' && Number(c.quality) > v.p) text += ' (H.264 tops out here; pick Best quality for higher)';
    else if (v && c.codec === 'compatible' && c.quality === 'best' && info.video.some((x) => x.p > v.p)) text += ` · higher (up to ${Math.max(...info.video.map((x) => x.p))}p) needs Best quality`;
  } else {
    const f = c.format;
    $('#q').disabled = f !== 'mp3';
    const a = pickAudio(info, { m4a: 'aac', opus: 'opus' }[f] || 'best');
    const rawSize = (secs, ch, rate) => secs * (rate || 48000) * (ch || 2) * 2;
    const size = !a ? 0 : f === 'mp3' ? (Number(c.bitrate) / 8) * info.seconds
      : f === 'wav' ? rawSize(info.seconds, a.channels, a.sampleRate)
      : f === 'flac' ? rawSize(info.seconds, a.channels, a.sampleRate) * 0.55
      : a.size;
    const missing = (f === 'opus' && a && a.codec !== 'opus') || (f === 'm4a' && a && a.codec !== 'aac');
    text = !a ? 'No audio stream.' : missing ? `YouTube has no ${f === 'opus' ? 'Opus' : 'AAC'} audio for this video. Pick another format.`
      : `Saves ${f.toUpperCase()}${f === 'mp3' ? ' ' + Number(c.bitrate) / 1000 + ' kbps' : ''} · about ${fmtSize(size)}${settings.cover !== false && f !== 'wav' ? ' · with cover art' : ''}`;
  }
  $('#plan').textContent = text;
}

$('#download').addEventListener('click', () => {
  if (!current) return;
  port.postMessage({ type: 'download', videoId: current.info.id, sourceUrl: current.sourceUrl, title: current.info.title, choice: choice() });
});

const STATUS = {
  queued: () => 'Waiting',
  fetching: () => 'Getting stream links…',
  downloading: (j) => `Downloading ${Math.round((j.progress || 0) * 100)}%${j.detail ? ' · ' + j.detail : ''}`,
  converting: (j) => `${j.detail || 'Building file…'} ${Math.round((j.progress || 0) * 100)}%`,
  saving: () => 'Saving…',
  done: (j) => `Saved · ${(j.filename || '').split('/').pop()}${j.size ? ' · ' + fmtSize(j.size) : ''}`,
  cancelled: () => 'Cancelled',
  error: (j) => j.error || 'Failed',
};

function renderQueue(jobs) {
  $('#queue-section').hidden = !jobs.length;
  const tpl = $('#job-tpl');
  $('#queue').replaceChildren(...jobs.map((j) => {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.dataset.s = j.status;
    li.querySelector('.job-title').textContent = j.title || 'Video';
    li.querySelector('.job-title').title = [j.title, j.label].filter(Boolean).join(' · ');
    li.querySelector('.bar span').style.width = `${j.status === 'done' ? 100 : Math.round((j.progress || 0) * 100)}%`;
    li.querySelector('.job-status').textContent = (STATUS[j.status] || (() => j.status))(j);
    const btn = li.querySelector('.job-btn');
    if (['queued', 'fetching', 'downloading', 'converting'].includes(j.status)) {
      btn.textContent = 'Cancel';
      btn.onclick = () => port.postMessage({ type: 'cancel', jobId: j.id });
    } else if (['error', 'cancelled'].includes(j.status)) {
      btn.textContent = 'Retry';
      btn.onclick = () => port.postMessage({ type: 'retry', jobId: j.id });
    } else btn.remove();
    return li;
  }));
}

port.onMessage.addListener((msg) => {
  if (msg.type === 'state') renderQueue(msg.jobs);
  if (msg.type === 'info') {
    if (msg.error === 'not_video') message('Open a YouTube video (or paste its link above), then click the icon again.');
    else if (msg.error) message(msg.error, true);
    else renderVideo(msg);
  }
});
$('#clear').addEventListener('click', () => port.postMessage({ type: 'clear' }));
$('#source').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = $('#url').value.trim();
  if (url) load(url);
});

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  const url = tab && tab.url;
  if (url && /youtube\.com|youtu\.be/.test(url)) { $('#url').value = url; load(url); }
  else message('Open a YouTube video (or paste its link above).');
});
