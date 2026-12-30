// Shared settings page (identical copy in youtube-mp4 and youtube-mp3; app.js decides the fields).
import { APP } from './app.js';
import { audioFormatOf, buildFilename } from './yt-core.js';

const dark = matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.style.setProperty('--accent', dark ? APP.accentDark : APP.accent);
document.querySelector('#app-name').textContent = `${APP.name} settings`;
document.title = `${APP.name} settings`;

const SAMPLE = { id: 'dQw4w9WgXcQ', title: 'My Favourite Song (Official Video)', channel: 'Some Artist', date: '2024-05-17' };
const SAMPLE_SHORT = { id: 'aBcDeFgHiJk', title: 'Wait for the end #shorts #funny', channel: 'Some Artist', date: '2024-06-02', isShort: true };

const SECTIONS = APP.kind === 'mp4' ? [
  ['Video', [
    { key: 'quality', type: 'select', label: 'Default quality', hint: 'The highest quality the video has, up to this. You can change it per download.',
      options: [['best', 'Best available'], ['2160', '2160p (4K)'], ['1440', '1440p (2K)'], ['1080', '1080p (Full HD)'], ['720', '720p (HD)'], ['480', '480p'], ['360', '360p']] },
    { key: 'codec', type: 'select', label: 'Default format',
      hint: 'Most compatible plays on every device and editor (H.264, usually up to 1080p). Best quality unlocks 1440p/4K (VP9 or AV1). Smallest file uses AV1.',
      options: [['compatible', 'Most compatible (H.264)'], ['quality', 'Best quality (VP9/AV1, up to 4K)'], ['small', 'Smallest file (AV1)']] },
    { key: 'prefer60', type: 'check', label: 'Prefer 60 fps when available', hint: 'Turn off to get the 30 fps version (smaller files).' },
    { key: 'container', type: 'select', label: 'Default file type',
      hint: 'MP4 plays everywhere. MKV holds any codec. WebM uses VP9/AV1 with Opus audio. MOV is Apple\'s format (H.264/AAC) for QuickTime, iMovie and Final Cut. None of them re-encode, so quality is the same.',
      options: [['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM'], ['mov', 'MOV']] },
    { key: 'audio', type: 'select', label: 'Audio track', hint: 'AAC plays everywhere. Opus is slightly better quality but some older players can\'t play it inside MP4.',
      options: [['aac', 'AAC (most compatible)'], ['opus', 'Opus (better quality)']] },
  ]],
] : [
  ['Audio', [
    { key: 'format', type: 'select', label: 'Default format',
      hint: 'MP3 plays everywhere. M4A and Opus keep YouTube\'s original audio exactly as it is (no conversion). WAV is uncompressed (big files, good for editing). FLAC is lossless but smaller than WAV.',
      options: [['mp3', 'MP3'], ['m4a', 'M4A (original AAC)'], ['opus', 'Opus (original)'], ['wav', 'WAV (uncompressed)'], ['flac', 'FLAC (lossless)']] },
    { key: 'bitrate', type: 'select', label: 'MP3 quality', hint: 'Only used for MP3.',
      options: [['320000', '320 kbps (best)'], ['256000', '256 kbps'], ['192000', '192 kbps'], ['128000', '128 kbps (small)']] },
    { key: 'album', type: 'select', label: 'Album tag', hint: 'What music players show as the album.',
      options: [['channel', 'Channel name'], ['youtube', '"YouTube"'], ['none', 'Leave empty']] },
  ]],
];

SECTIONS.push(['File names', [
  { key: 'pattern', type: 'text', label: 'File name pattern', hint: 'Use {title} {channel} {date} {quality} {id} {type}. {type} becomes "Short" or "Video". Example: {channel} - {title}' },
  { key: 'folder', type: 'text', label: 'Folder inside Downloads', hint: 'Leave empty to save straight into Downloads. Use / for subfolders, e.g. YouTube/Music' },
  { key: 'shortsFolder', type: 'text', label: 'Shorts subfolder', hint: 'Shorts are saved in this folder inside the one above. Leave empty to keep them with everything else.' },
  { key: 'removeHashtags', type: 'check', label: 'Remove #hashtags from titles', hint: 'Shorts titles are often full of tags like #shorts #funny. With this on, "Wait for the end #shorts" is saved as "Wait for the end".' },
  { key: 'preview', type: 'preview', label: 'Example' },
  { key: 'saveAs', type: 'check', label: 'Ask where to save each file' },
]]);
SECTIONS.push(['Tags', [
  { key: 'tags', type: 'check', label: 'Write title, channel, date and video link into the file', hint: 'Shows up in music/video players and file properties.' },
  { key: 'cover', type: 'check', label: 'Embed the thumbnail as cover art' },
]]);

const form = document.querySelector('#form');
let settings;

function build() {
  for (const [title, fields] of SECTIONS) {
    const fs = document.createElement('fieldset');
    const lg = document.createElement('legend');
    lg.textContent = title;
    fs.append(lg);
    for (const f of fields) {
      const wrap = document.createElement(f.type === 'check' ? 'label' : 'div');
      wrap.className = f.type === 'check' ? 'check' : 'field';
      if (f.type === 'check') {
        const input = Object.assign(document.createElement('input'), { type: 'checkbox', id: f.key, checked: !!settings[f.key] });
        const text = document.createElement('span');
        text.textContent = f.label;
        if (f.hint) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = f.hint; text.append(h); }
        wrap.append(input, text);
      } else {
        const label = document.createElement(f.type === 'preview' ? 'span' : 'label');
        label.textContent = f.label;
        if (f.type !== 'preview') label.htmlFor = f.key;
        const s = document.createElement('span'); s.append(label);
        wrap.append(s);
        let input;
        if (f.type === 'select') {
          input = document.createElement('select');
          for (const [v, t] of f.options) input.append(new Option(t, v, false, String(v) === String(settings[f.key])));
        } else if (f.type === 'text') {
          input = Object.assign(document.createElement('input'), { type: 'text', value: settings[f.key] ?? '' });
        } else {
          input = document.createElement('div');
          input.className = 'preview';
        }
        input.id = f.key;
        wrap.append(input);
        if (f.hint) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = f.hint; wrap.append(h); }
      }
      fs.append(wrap);
    }
    form.append(fs);
  }
  const actions = document.createElement('div');
  actions.className = 'actions';
  const reset = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Reset to defaults' });
  const saved = Object.assign(document.createElement('span'), { className: 'saved', id: 'saved' });
  actions.append(reset, saved);
  form.append(actions);
  reset.addEventListener('click', async () => {
    await chrome.storage.sync.set({ settings: { ...APP.defaults } });
    location.reload();
  });
  form.addEventListener('input', save);
  form.addEventListener('change', save);
  preview();
}

function read() {
  const out = { ...settings };
  for (const [, fields] of SECTIONS) {
    for (const f of fields) {
      const el = document.getElementById(f.key);
      if (f.type === 'check') out[f.key] = el.checked;
      else if (f.type === 'select' || f.type === 'text') out[f.key] = el.value;
    }
  }
  return out;
}

function preview() {
  const s = read();
  const fmt = APP.kind === 'mp4' ? (s.container || 'mp4') : audioFormatOf({}, s);
  const quality = APP.kind === 'mp4' ? '1080p60' : fmt === 'mp3' ? `${Number(s.bitrate) / 1000}kbps` : ['wav', 'flac'].includes(fmt) ? 'lossless' : 'original';
  const opts = { removeHashtags: s.removeHashtags !== false, shortsFolder: s.shortsFolder || '' };
  document.getElementById('preview').textContent = [
    'Downloads/' + buildFilename(s.pattern, s.folder, SAMPLE, { quality }, fmt, opts),
    'Downloads/' + buildFilename(s.pattern, s.folder, SAMPLE_SHORT, { quality: APP.kind === 'mp4' ? '1080p' : quality }, fmt, opts),
  ].join('\n');
}

let timer;
function save() {
  settings = read();
  preview();
  clearTimeout(timer);
  timer = setTimeout(async () => {
    await chrome.storage.sync.set({ settings });
    const el = document.getElementById('saved');
    el.textContent = 'Saved';
    setTimeout(() => { el.textContent = ''; }, 1500);
  }, 250);
}

chrome.storage.sync.get('settings').then(({ settings: s }) => {
  settings = { ...APP.defaults, ...(s || {}) };
  build();
});
