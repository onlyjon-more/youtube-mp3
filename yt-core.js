// Shared YouTube code (identical copy in youtube-mp4 and youtube-mp3).
//
// How a video's streams are found (checked against live YouTube, December 2026):
//   1. Read the watch page once for its visitorData (a session id YouTube hands every visitor).
//   2. Ask YouTube's player API for the video as the Apple Vision Pro client ("VISIONOS"). For that
//      client YouTube returns plain stream links: no scrambled signatures, no throttling token and
//      no proof-of-origin token, from 144p up to 4K, plus AAC and Opus audio.
// Video and audio come as separate streams; the converter combines or converts them.
// If YouTube changes this, only CLIENT below should need updating.

export const CLIENT = {
  name: 'VISIONOS',
  id: 101,
  context: {
    clientName: 'VISIONOS',
    clientVersion: '1.02',
    deviceMake: 'Apple',
    deviceModel: 'RealityDevice17,1',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    osName: 'visionOS',
    osVersion: '26.5.23O471',
    hl: 'en',
    gl: 'US',
  },
};

export function videoIdFromUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (_) { return null; }
  const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  const ok = (id) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.slice(1, 12));
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return null;
  if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
  const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
  return m ? ok(m[2]) : null;
}

// The watch page gives the visitorData the player API needs, plus the upload date.
async function watchPage(videoId) {
  const url = `https://www.youtube.com/watch?v=${videoId}&hl=en`;
  const read = async (credentials) => {
    const html = await (await fetch(url, { credentials })).text();
    return {
      visitor: (html.match(/"VISITOR_DATA":"([^"]+)"/) || [])[1] || null,
      date: (html.match(/"(?:publishDate|uploadDate)":"(\d{4}-\d{2}-\d{2})/) || [])[1] || '',
    };
  };
  // Anonymous first; with your cookies only if YouTube showed a consent page instead.
  let page = await read('omit');
  if (!page.visitor) page = await read('include');
  if (!page.visitor) throw new Error('YouTube did not answer as expected (no visitor data). Open the video on youtube.com once, then try again.');
  return page;
}

const codecOf = (mime) => {
  const c = (mime.match(/codecs="([^"]+)"/) || [])[1] || '';
  if (/^avc1/.test(c)) return 'h264';
  if (/^vp0?9/.test(c)) return 'vp9';
  if (/^av01/.test(c)) return 'av1';
  if (/^mp4a/.test(c)) return 'aac';
  if (/^opus/.test(c)) return 'opus';
  return c.split('.')[0] || 'unknown';
};

// sourceUrl (optional) is the link you opened; a /shorts/ link marks the video as a Short.
export async function getVideoInfo(videoId, sourceUrl = '') {
  const page = await watchPage(videoId);
  const visitor = page.visitor;
  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    credentials: 'omit',
    headers: {
      'content-type': 'application/json',
      'x-youtube-client-name': String(CLIENT.id),
      'x-youtube-client-version': CLIENT.context.clientVersion,
      'x-goog-visitor-id': visitor,
    },
    body: JSON.stringify({
      context: { client: { ...CLIENT.context, visitorData: visitor } },
      videoId,
      contentCheckOk: true,
      racyCheckOk: true,
      playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS' } },
    }),
  });
  if (!res.ok) throw new Error(`YouTube's player API answered HTTP ${res.status}.`);
  const pr = await res.json();
  const status = pr.playabilityStatus || {};
  if (status.status !== 'OK') {
    const why = status.reason || (status.messages && status.messages[0]) || status.status || 'unknown reason';
    throw new Error(`YouTube won't play this video here: ${why}`);
  }
  const d = pr.videoDetails || {};
  if (d.isLive || d.isLiveContent && !pr.streamingData?.adaptiveFormats?.length) throw new Error('Live streams can\'t be downloaded.');
  const micro = (pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
  const all = (pr.streamingData && pr.streamingData.adaptiveFormats) || [];

  const video = [];
  const audio = [];
  for (const f of all) {
    if (!f.url) continue; // ciphered or SABR-only formats aren't used
    const base = { itag: f.itag, url: f.url, mime: f.mimeType.split(';')[0], codec: codecOf(f.mimeType), bitrate: f.bitrate || 0, size: Number(f.contentLength) || 0 };
    if (f.mimeType.startsWith('video/')) {
      // "p" is the shorter side, as YouTube labels it: a vertical 1080x1920 Short is 1080p.
      const p = Math.min(f.width || f.height, f.height || f.width);
      video.push({ ...base, width: f.width, height: f.height, p, fps: f.fps || 30, label: f.qualityLabel || `${p}p` });
    } else if (f.mimeType.startsWith('audio/')) {
      const track = f.audioTrack || {};
      audio.push({ ...base, sampleRate: Number(f.audioSampleRate) || 0, channels: f.audioChannels || 2, drc: !!f.isDrc, original: track.audioIsDefault !== false, language: track.displayName || '' });
    }
  }
  if (!video.length && !audio.length) throw new Error('YouTube returned no downloadable streams for this video.');

  // A Short: opened from a /shorts/ link, or a vertical video of 3 minutes or less.
  const vertical = video.length > 0 && video.every((v) => v.height > v.width);
  const isShort = sourceUrl.includes('/shorts/') || (vertical && (Number(d.lengthSeconds) || 0) <= 180);
  const thumbs = (d.thumbnail && d.thumbnail.thumbnails) || [];
  const thumb = thumbs.length ? thumbs.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a)).url : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  return {
    id: videoId,
    title: d.title || videoId,
    channel: d.author || micro.ownerChannelName || '',
    seconds: Number(d.lengthSeconds) || 0,
    date: micro.publishDate || micro.uploadDate || page.date || '',
    description: d.shortDescription || '',
    thumbnail: thumb.split('?')[0],
    isShort,
    video,
    audio,
  };
}

// --- choosing streams ------------------------------------------------------------------------

// Best audio: the original (default) track, not the volume-compressed "DRC" copy, highest bitrate.
export function pickAudio(info, prefer /* 'aac' | 'opus' | 'best' */, container) {
  const pool = info.audio.filter((a) => !a.drc && a.original);
  let list = pool.length ? pool : info.audio;
  const allowed = container && CONTAINERS[container] && CONTAINERS[container].audio;
  if (allowed && list.some((a) => allowed.includes(a.codec))) list = list.filter((a) => allowed.includes(a.codec));
  const rank = (a) => (prefer === 'aac' ? (a.codec === 'aac' ? 1e7 : 0) : prefer === 'opus' ? (a.codec === 'opus' ? 1e7 : 0) : 0) + a.bitrate;
  return [...list].sort((a, b) => rank(b) - rank(a))[0] || null;
}

// The distinct qualities on offer, e.g. [{height: 2160, fps: 60, label: '2160p60', codecs: [...]}].
export function qualities(info) {
  const map = new Map();
  for (const v of info.video) {
    const key = `${v.p}:${v.fps > 30 ? 60 : 30}`;
    const q = map.get(key) || { height: v.p, fps: v.fps > 30 ? 60 : 30, label: `${v.p}p${v.fps > 30 ? v.fps : ''}`, codecs: new Set(), size: 0 };
    q.codecs.add(v.codec);
    q.size = Math.max(q.size, v.size);
    map.set(key, q);
  }
  return [...map.values()].map((q) => ({ ...q, codecs: [...q.codecs] })).sort((a, b) => b.height - a.height || b.fps - a.fps);
}

const CODEC_ORDER = {
  compatible: ['h264', 'vp9', 'av1'],
  quality: ['vp9', 'av1', 'h264'],
  small: ['av1', 'vp9', 'h264'],
};

// Which codecs each file type can hold. WebM only takes VP9/AV1 video with Opus audio; MOV is
// Apple's format, so it gets H.264/AAC (what QuickTime and iMovie play).
export const CONTAINERS = {
  mp4: { video: ['h264', 'vp9', 'av1'], audio: ['aac', 'opus'] },
  mkv: { video: ['h264', 'vp9', 'av1'], audio: ['aac', 'opus'] },
  webm: { video: ['vp9', 'av1'], audio: ['opus'] },
  mov: { video: ['h264'], audio: ['aac'] },
};

// maxHeight: a number or 'best' (shorter side, e.g. 1080); codecMode: compatible | quality | small;
// prefer60: boolean; container: mp4 | mkv | webm | mov.
export function pickVideo(info, { maxHeight = 'best', codecMode = 'compatible', prefer60 = true, container = 'mp4' } = {}) {
  const order = CODEC_ORDER[codecMode] || CODEC_ORDER.compatible;
  const allowed = (CONTAINERS[container] || CONTAINERS.mp4).video;
  const fits = info.video.filter((v) => allowed.includes(v.codec));
  const source = fits.length ? fits : info.video;
  let pool = source.filter((v) => maxHeight === 'best' || v.p <= Number(maxHeight));
  if (!pool.length) pool = [...source].sort((a, b) => a.p - b.p).slice(0, 1);
  // "Most compatible" means H.264 whenever YouTube offers it, even if that caps the resolution.
  if (codecMode === 'compatible' && pool.some((v) => v.codec === 'h264')) pool = pool.filter((v) => v.codec === 'h264');
  const top = Math.max(...pool.map((v) => v.p));
  let atTop = pool.filter((v) => v.p === top);
  const want60 = atTop.filter((v) => (prefer60 ? v.fps > 30 : v.fps <= 30));
  if (want60.length) atTop = want60;
  atTop.sort((a, b) => order.indexOf(a.codec) - order.indexOf(b.codec) || b.bitrate - a.bitrate);
  return atTop[0] || null;
}

// Older settings stored "m4a" as a bitrate; it's a format now.
export function audioFormatOf(choice, settings) {
  if (choice.format) return choice.format;
  if (choice.bitrate === 'm4a' || settings.bitrate === 'm4a') return 'm4a';
  return settings.format || 'mp3';
}

// --- names -----------------------------------------------------------------------------------

export function cleanName(s, max = 150) {
  return String(s || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]+/g, ' ')
    .replace(/\s+/g, ' ').trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, max).trim() || 'video';
}

// Titles of Shorts are often mostly hashtags ("Wait for it #shorts #funny"); drop them unless the
// title would be empty without them.
export function tidyTitle(title, removeHashtags = true) {
  if (!removeHashtags) return title;
  // A hashtag needs a letter: "#shorts" goes, "#1" in "Top 5 tips #1" stays.
  const t = String(title || '').replace(/(^|\s)#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+/gu, ' ').replace(/\s+/g, ' ').replace(/[\s|\-–—:]+$/, '').trim();
  return t || title;
}

// Pattern tokens: {title} {channel} {date} {quality} {id} {type} (Short or Video)
// opts: { removeHashtags, shortsFolder }: Shorts go into <folder>/<shortsFolder> when set.
export function buildFilename(pattern, folder, info, extras, ext, opts = {}) {
  const date = (info.date || '').slice(0, 10);
  const title = tidyTitle(info.title, opts.removeHashtags !== false);
  let name = String(pattern || '{title}')
    .replace(/\{type\}/g, info.isShort ? 'Short' : 'Video')
    .replace(/\{title\}/g, title)
    .replace(/\{channel\}/g, info.channel)
    .replace(/\{date\}/g, date)
    .replace(/\{quality\}/g, (extras && extras.quality) || '')
    .replace(/\{id\}/g, info.id);
  name = name.replace(/\s*-\s*-\s*/g, ' - ').replace(/^\s*-\s*|\s*-\s*$/g, '').replace(/\(\s*\)|\[\s*\]/g, '');
  const where = info.isShort && opts.shortsFolder ? `${folder || ''}/${opts.shortsFolder}` : folder;
  const parts = String(where || '').split(/[\\/]+/).map((p) => cleanName(p, 80)).filter((p) => p && p !== 'video');
  return [...parts, `${cleanName(name)}.${ext}`].join('/');
}
