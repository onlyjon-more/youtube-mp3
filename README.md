# YouTube Audio Saver

A Chrome extension that saves YouTube audio, from videos and Shorts, as **MP3** (up to 320 kbps), **M4A** or **Opus** (the original audio, no conversion), **WAV** (uncompressed) or **FLAC** (lossless). Title, artist, album, date and cover art are embedded. It has no account, no limits and no tracking.

![The window of YouTube Audio Saver](pictures/window.webp)

<sub>The real window. The video in it is made up.</sub>

## Install

![Four steps: download, open the page, load it, pin it](pictures/install.webp)

1. Click the green **Code** button on this page, then **Download ZIP**. Unpack it in a place where it can stay: Chrome keeps reading the files from there.
2. Type `chrome://extensions` in the address bar and press Enter. Switch on **Developer mode**, at the top right.
3. Click **Load unpacked** and pick the unpacked folder: the one with `manifest.json` in it.
4. Click the puzzle piece beside the address bar, then the pin at the purple music-note icon.

It also loads in Microsoft Edge: there the page is `edge://extensions`.

**Update:** download the ZIP again, put the new files in the same place, and press the round arrow of the extension on `chrome://extensions`. **Remove:** press **Remove** there.

## Use

1. Open a YouTube video, or paste a link into the popup.
2. Click the icon, pick the **Format** (and, for MP3, the **Quality**), and press **Download**.

## Settings

<img src="pictures/settings.webp" width="460" alt="The settings of YouTube Audio Saver">

| Setting | Choices |
|---|---|
| Default format | MP3 · M4A (original AAC) · Opus (original) · WAV (uncompressed, for editing) · FLAC (lossless, smaller than WAV) |
| MP3 quality | 320, 256, 192 or 128 kbps |
| Album tag | Channel name, "YouTube", or empty |
| File name pattern | Any mix of `{title}` `{channel}` `{date}` `{quality}` `{id}` `{type}`. The default is `{channel} - {title}` |
| Remove #hashtags | Removes tags from titles (handy for Shorts) |
| Folder | A folder inside Downloads (default `YouTube Audio`) |
| Ask where to save | On or off |
| Tags / cover art | Title, artist (channel), album, date, video link, and the thumbnail as cover |

## How it works

The extension takes YouTube's best original audio stream and encodes it to MP3 on your computer. It uses the LAME encoder, running inside the extension. A 10-minute video takes about 15 seconds.

M4A skips encoding entirely: it saves YouTube's AAC audio exactly as YouTube delivers it.

## Limits

No live streams, no age-restricted, members-only or private videos. If YouTube changes how it serves streams, `yt-core.js` is what needs updating.

## Files

- `yt-core.js`, `media.js`, `offscreen.js`, `background.js`, `popup.*`, `options.*`, `ui.css`. `app.js` sets what's specific to MP3.
- `lib/mediabunny.min.mjs` and `lib/mediabunny-mp3-encoder.*`: [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.5 and its MP3 encoder (MPL-2.0).
- `lib/LAME-*.txt`, `lib/LIBFLAC-*.txt`: the licences of the MP3 (LAME) and FLAC encoders.

## If something does not work

| What you see | What to do |
|---|---|
| Chrome says the manifest is missing | Open the folder once more: pick the one with `manifest.json` in it |
| "Open a YouTube video" although one is open | Click the icon while that tab is in front, or paste the link |
| A private, members-only or age-restricted video, or a live stream, fails | These can not be saved |
| It worked before and now it does not | YouTube changed something. Look here for a newer version |

## Please use it fairly

Save only what is yours or what you have permission to save. YouTube has its own rules about downloading, so check them. This extension is not made or approved by YouTube.

## Licence

My own code is MIT, see [LICENSE](LICENSE): use it, change it and share it, and keep the copyright line. The photos seen in the pictures are free ones from Unsplash and Wikimedia Commons and are not part of it.

The parts made by others keep their own licences. The texts are in the `lib` folder.

| Part | Licence |
|---|---|
| [Mediabunny](https://github.com/Vanilagy/mediabunny) and its MP3 and FLAC encoders | MPL 2.0 |
| LAME, inside the MP3 encoder | LGPL |
| libFLAC, inside the FLAC encoder | BSD (Xiph) |

Made by Jonathan George: [YouTube](https://www.youtube.com/@onlyjon_more), [Instagram](https://www.instagram.com/onlyjon.more/), [LinkedIn](https://www.linkedin.com/in/jonathgeo/). More of my projects: [github.com/onlyjon-more](https://github.com/onlyjon-more)
