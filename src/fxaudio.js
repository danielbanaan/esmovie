// Esmovie - geluid-effecten vooraf berekenen voor de preview.
// Het hele geluid van een bronbestand gaat één keer door dezelfde FFmpeg-filters
// als bij de export; de editor speelt dat bestand daarna synchroon met het beeld af.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const fx = require('./fxdefs');

const busy = new Map(); // sleutel -> Promise<bestand>

function renderFxAudio(ffmpegPath, cacheDir, file, audioId) {
  const st = fs.statSync(file);
  const key = crypto.createHash('sha1').update([file, st.size, st.mtimeMs, audioId, 'v1'].join('|')).digest('hex').slice(0, 20);
  const out = path.join(cacheDir, key + '.m4a');
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (busy.has(key)) return busy.get(key);
  fs.mkdirSync(cacheDir, { recursive: true });
  const ir = path.join(cacheDir, 'ir.wav');
  if (!fs.existsSync(ir)) fs.writeFileSync(ir, fx.makeImpulse());
  const lines = fx.audioLines(audioId, '[ab]', '[aout]', 0);
  if (!lines.length) return Promise.reject(new Error('Onbekend effect.'));
  const graph = ['[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[ab]', ...lines].join(';');
  const tmp = out + '.tmp.m4a';
  const p = new Promise((resolve, reject) => {
    const proc = spawn(ffmpegPath, ['-y', '-hide_banner', '-nostdin', '-i', file, '-vn', '-filter_complex', graph, '-map', '[aout]', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', tmp], { cwd: cacheDir, windowsHide: true });
    let log = '';
    proc.stderr.on('data', (d) => (log = (log + d).slice(-3000)));
    proc.on('error', reject);
    proc.on('close', (code) => {
      busy.delete(key);
      if (code === 0) { fs.renameSync(tmp, out); resolve(out); }
      else { fs.rmSync(tmp, { force: true }); reject(new Error('Effect voorbereiden mislukt.\n' + log.split('\n').slice(-6).join('\n'))); }
    });
  });
  busy.set(key, p);
  return p;
}

module.exports = { renderFxAudio };
