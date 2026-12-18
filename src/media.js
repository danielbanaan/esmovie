// Miniaturen (voor de mediabrowser en de tijdlijn) en achtergrond-clips maken met FFmpeg.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { FORMATS } = require('./ffmpeg');

function run(ffmpegPath, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d.toString()).slice(-3000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.split('\n').slice(-4).join('\n')))));
  });
}

// Voert taken uit met maximaal `n` tegelijk.
async function pool(items, n, fn) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) {
      const k = i++;
      await fn(items[k], k);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

const busy = new Map(); // zelfde bestand niet twee keer tegelijk verwerken

// Maakt `count` kleine JPG-beeldjes, gelijk verdeeld over de video. Worden bewaard in
// userData/thumbs zodat ze de volgende keer meteen klaar staan.
function thumbnails(ffmpegPath, cacheRoot, file, duration, count) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    return Promise.resolve(null);
  }
  count = Math.max(1, Math.min(60, Math.round(count) || 1));
  const key = crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}|${count}`).digest('hex').slice(0, 16);
  if (busy.has(key)) return busy.get(key);
  const job = (async () => {
    const dir = path.join(cacheRoot, key);
    const times = Array.from({ length: count }, (_, k) => (duration * (k + 0.5)) / count);
    const files = times.map((_, k) => path.join(dir, `${String(k).padStart(2, '0')}.jpg`));
    if (!files.every((f) => fs.existsSync(f))) {
      fs.mkdirSync(dir, { recursive: true });
      await pool(times, 3, async (tm, k) => {
        if (fs.existsSync(files[k])) return;
        const tmp = files[k] + '.tmp.jpg';
        try {
          await run(ffmpegPath, ['-hide_banner', '-nostdin', '-y', '-ss', tm.toFixed(3), '-i', file, '-frames:v', '1', '-vf', 'scale=-2:108', '-q:v', '5', tmp]);
          fs.renameSync(tmp, files[k]);
        } catch {
          // beeldje overslaan (bv. net voorbij het einde); het vorige wordt dan gebruikt
        }
      });
    }
    return { times, files: files.map((f) => (fs.existsSync(f) ? f : null)) };
  })().finally(() => busy.delete(key));
  busy.set(key, job);
  return job;
}

// Een stilstaande of bewegende achtergrond als echte videoclip (zonder geluid), zodat
// de preview en de export er niets speciaals voor hoeven te doen.
const BG_SECONDS = 15;
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? '0x' + c.slice(1) : '0x000000');
async function background(ffmpegPath, outDir, spec, format) {
  const { w: W, h: H } = FORMATS[format] || FORMATS.landscape;
  const colors = (spec.colors || []).slice(0, 4).map(hex);
  const kind = spec.kind === 'gradient' && colors.length > 1 ? 'gradient' : 'color';
  const moving = kind === 'gradient' && !!spec.moving;
  const key = crypto.createHash('sha1').update(JSON.stringify([kind, colors, moving, spec.type, W, H, BG_SECONDS])).digest('hex').slice(0, 12);
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `achtergrond-${key}.mp4`);
  if (fs.existsSync(out)) return out;
  let src;
  if (kind === 'color') {
    src = `color=c=${colors[0] || '0x000000'}:s=${W}x${H}:r=30:d=${BG_SECONDS}`;
  } else {
    const cs = colors.map((c, i) => `c${i}=${c}`).join(':');
    const type = ['linear', 'radial', 'circular'].includes(spec.type) ? spec.type : 'linear';
    src = `gradients=s=${W / 2}x${H / 2}:r=30:d=${BG_SECONDS}:n=${colors.length}:${cs}:x0=0:y0=0:x1=${W / 2}:y1=${H / 2}:type=${type}:speed=${moving ? 0.02 : 0},scale=${W}:${H}`;
  }
  const tmp = out + '.tmp.mp4';
  await run(ffmpegPath, [
    '-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', src,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp,
  ]);
  fs.renameSync(tmp, out);
  return out;
}

module.exports = { thumbnails, background };
