// Geluiden van internet halen naar "Mijn geluiden".
// Directe links naar mp3/wav/ogg/m4a worden zelf gedownload; voor andere links (YouTube, TikTok,
// Instagram, soundboard-sites) en voor zoekopdrachten gebruiken we yt-dlp, dat de app de eerste
// keer zelf ophaalt van de officiële GitHub-releases.
const { app, net } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const isWin = process.platform === 'win32';
const toolsDir = () => path.join(app.getPath('userData'), 'tools');
const ytDlpPath = () => (isWin ? path.join(toolsDir(), 'yt-dlp.exe') : 'yt-dlp');
const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
const DIRECT_AUDIO = /\.(mp3|wav|ogg|m4a|aac|flac)(\?.*)?$/i;

const safeName = (s) =>
  String(s || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'geluid';

function uniquePath(dir, base, ext) {
  let p = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

async function fetchToFile(url, file) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 Esmovie' } });
  if (!res.ok) throw new Error(`Downloaden mislukt (${res.status}).`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

async function ensureYtDlp(status) {
  if (!isWin) return;
  if (fs.existsSync(ytDlpPath())) return;
  status('Downloadhulp (yt-dlp) ophalen, eenmalig…');
  fs.mkdirSync(toolsDir(), { recursive: true });
  const tmp = ytDlpPath() + '.part';
  await fetchToFile(YTDLP_URL, tmp);
  fs.renameSync(tmp, ytDlpPath());
}

let currentVideo = null; // lopende video-download, zodat hij geannuleerd kan worden

function run(cmd, args, onLine = null, onSpawn = null) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    if (onSpawn) onSpawn(p);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => {
      out += d;
      if (onLine) String(d).split(/[\r\n]+/).forEach((l) => l.trim() && onLine(l.trim()));
    });
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', (e) => resolve({ code: -1, out, err: e.message }));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// Knipt een stuk uit een audiobestand en zet het om naar mp3.
async function trim(ffmpegPath, src, dest, from, to) {
  const args = ['-y', '-hide_banner'];
  if (from > 0) args.push('-ss', String(from));
  if (to > 0) args.push('-t', String(to - from));
  args.push('-i', src);
  const r = await run(ffmpegPath, [...args, '-vn', '-ac', '2', '-ar', '44100', '-b:a', '192k', dest]);
  if (r.code !== 0) throw new Error('Knippen mislukt.');
}

/**
 * opts: { url?, query?, name?, from?, to? }
 *  - url: link naar een video/geluid
 *  - query: zoekterm; de app pakt dan het eerste korte YouTube-resultaat
 * Geeft het pad van het nieuwe bestand terug.
 */
async function importSound(ffmpegPath, dir, opts, status = () => {}) {
  fs.mkdirSync(dir, { recursive: true });
  const from = Math.max(0, Number(opts.from) || 0);
  const to = Math.max(0, Number(opts.to) || 0);
  if (to && to <= from) throw new Error('"Tot" moet na "Van" liggen.');
  const url = String(opts.url || '').trim();
  const query = String(opts.query || '').trim();
  if (!url && !query) throw new Error('Plak eerst een link.');
  if (url && !/^https?:\/\//i.test(url)) throw new Error('Dat is geen geldige link (hij moet met http:// of https:// beginnen).');

  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'esmovie-dl-'));
  try {
    let got;
    if (url && DIRECT_AUDIO.test(new URL(url).pathname)) {
      status('Downloaden…');
      got = path.join(work, 'in' + path.extname(new URL(url).pathname).toLowerCase());
      await fetchToFile(url, got);
    } else {
      await ensureYtDlp(status);
      status(query ? `Zoeken naar "${query}"…` : 'Geluid ophalen…');
      const args = ['-x', '--audio-format', 'mp3', '--no-playlist', '--no-mtime', '--max-filesize', '80M', '-o', path.join(work, 'dl.%(ext)s'), '--print', 'after_move:%(title)s'];
      if (path.isAbsolute(ffmpegPath)) args.push('--ffmpeg-location', ffmpegPath);
      if (query) args.push('--match-filter', 'duration < 60', '--max-downloads', '1', `ytsearch8:${query} sound effect`);
      else args.push(url);
      let r = await run(ytDlpPath(), args);
      let file = fs.readdirSync(work).find((f) => f.startsWith('dl.') && f.endsWith('.mp3'));
      if (!file && isWin) {
        // Sites veranderen vaak; eerst yt-dlp bijwerken en het nog één keer proberen.
        status('Downloadhulp bijwerken en opnieuw proberen…');
        await run(ytDlpPath(), ['-U']);
        r = await run(ytDlpPath(), args);
        file = fs.readdirSync(work).find((f) => f.startsWith('dl.') && f.endsWith('.mp3'));
      }
      if (!file) {
        const line = (r.err.split('\n').reverse().find((l) => /ERROR/.test(l)) || '').replace(/^ERROR:\s*/, '');
        throw new Error(query ? `Niets gevonden voor "${query}".` : 'Kon geen geluid van deze link halen.' + (line ? '\n' + line : ''));
      }
      got = path.join(work, file);
      if (!opts.name) opts.name = r.out.trim().split('\n').pop();
    }
    const base = safeName(opts.name || (query ? query : path.basename(new URL(url).pathname).replace(/\.[^.]+$/, '')));
    const dest = uniquePath(dir, base, '.mp3');
    status('Opslaan…');
    if (from || to || path.extname(got).toLowerCase() !== '.mp3') await trim(ffmpegPath, got, dest, from, to);
    else fs.copyFileSync(got, dest);
    return dest;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------- Video van link (YouTube enz.) ----------
// Liefst H.264 + AAC in mp4 (speelt overal af en exporteert snel), max. 1080p.
const VIDEO_FORMAT = [
  'bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]',
  'b[ext=mp4][vcodec^=avc1][height<=1080]',
  'bv*[height<=1080]+ba',
  'b[height<=1080]',
  'b',
].join('/');

const isYouTube = (u) => /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(u).hostname);

/**
 * Haalt een video van een link (YouTube, TikTok, Instagram, Vimeo…) en zet hem als mp4 in `dir`.
 * status(msg, pct?) meldt de voortgang. Geeft het pad van het nieuwe bestand terug.
 */
async function importVideo(ffmpegPath, dir, opts, status = () => {}) {
  let url = String(opts.url || '').trim();
  if (!url) throw new Error('Plak eerst een link.');
  if (!/^https?:\/\//i.test(url)) {
    if (/^(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(url)) url = 'https://' + url;
    else throw new Error('Dat is geen geldige link (hij moet met http:// of https:// beginnen).');
  }
  try { new URL(url); } catch { throw new Error('Dat is geen geldige link.'); }
  if (currentVideo) throw new Error('Er wordt al een video opgehaald.');
  fs.mkdirSync(dir, { recursive: true });

  const work = fs.mkdtempSync(path.join(app.getPath('temp'), 'esmovie-vid-'));
  const job = { proc: null, cancelled: false };
  currentVideo = job;
  try {
    await ensureYtDlp(status);
    const args = [
      '-f', VIDEO_FORMAT, '--merge-output-format', 'mp4', '--no-playlist', '--no-mtime',
      '--newline', '--progress', '--no-colors',
      '-o', path.join(work, 'dl.%(ext)s'),
      '--print', 'before_dl:TITLE %(title)s',
    ];
    if (path.isAbsolute(ffmpegPath)) args.push('--ffmpeg-location', ffmpegPath);
    args.push(url);
    let title = '';
    let part = 0; // video en geluid worden apart gedownload
    const onLine = (l) => {
      if (l.startsWith('TITLE ')) { title = l.slice(6); status(`"${title}" ophalen…`); return; }
      if (/^\[download\] Destination:/.test(l)) part++;
      const m = l.match(/^\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+\S+))?/);
      if (m) status(`Downloaden${part > 1 ? ' (geluid)' : ''}… ${Math.floor(+m[1])}%${m[2] ? ' van ' + m[2].replace(/iB$/, 'B') : ''}`, +m[1]);
      else if (/^\[Merger\]/.test(l)) status('Beeld en geluid samenvoegen…');
    };
    const attempt = () => run(ytDlpPath(), args, onLine, (p) => (job.proc = p));
    const find = () => fs.readdirSync(work).find((f) => f.startsWith('dl.') && /\.(mp4|mkv|webm|mov)$/i.test(f));
    status(isYouTube(url) ? 'YouTube-video zoeken…' : 'Video zoeken…');
    let r = await attempt();
    let file = find();
    if (!file && !job.cancelled && isWin) {
      status('Downloadhulp bijwerken en opnieuw proberen…');
      await run(ytDlpPath(), ['-U']);
      r = await attempt();
      file = find();
    }
    if (job.cancelled) throw new Error('Geannuleerd.');
    if (!file) {
      const line = (r.err.split('\n').reverse().find((l) => /ERROR/.test(l)) || '').replace(/^ERROR:\s*/, '');
      throw new Error('Kon geen video van deze link halen.' + (line ? '\n' + line : ''));
    }
    const got = path.join(work, file);
    const dest = uniquePath(dir, safeName(opts.name || title || 'video'), path.extname(file).toLowerCase());
    status('Opslaan…', 100);
    try { fs.renameSync(got, dest); } catch { fs.copyFileSync(got, dest); }
    return dest;
  } finally {
    currentVideo = null;
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function cancelVideo() {
  if (!currentVideo) return;
  currentVideo.cancelled = true;
  if (currentVideo.proc) currentVideo.proc.kill();
}

module.exports = { importSound, importVideo, cancelVideo, safeName };
