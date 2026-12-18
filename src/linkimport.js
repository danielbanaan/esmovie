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

function run(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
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

module.exports = { importSound, safeName };
