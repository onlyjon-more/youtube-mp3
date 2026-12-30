// What makes this extension "YouTube to MP3" (the youtube-mp4 copy has its own app.js).
export const APP = {
  kind: 'mp3',
  name: 'YouTube Audio Saver',
  accent: '#6d3df5',
  accentDark: '#a98bff',
  defaults: {
    format: 'mp3', // mp3 | m4a | opus | wav | flac
    bitrate: '320000', // MP3 quality: 320000 | 256000 | 192000 | 128000
    album: 'channel', // album tag: channel | youtube | none
    pattern: '{channel} - {title}', // tokens: {title} {channel} {date} {quality} {id}
    folder: 'YouTube Audio', // inside your Downloads folder
    shortsFolder: '', // audio from Shorts goes with the rest unless you set a folder
    removeHashtags: true,
    saveAs: false, // ask where to save each file
    tags: true, // write title / artist / date / link into the file
    cover: true, // embed the thumbnail as cover art
  },
};
