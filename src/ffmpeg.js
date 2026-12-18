// Alles wat met FFmpeg te maken heeft: bestanden uitlezen en de export-opdracht bouwen.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fx = require('./fxdefs');

const FPS = 30;
const FORMATS = {
  landscape: { w: 1920, h: 1080 },
  portrait: { w: 1080, h: 1920 },
  square: { w: 1080, h: 1080 },
};
// Tekstgrootte als deel van de kortste beeldzijde (zelfde formule als in de preview).
const TEXT_SIZES = { small: 0.045, medium: 0.07, large: 0.1 };
function textSize(W, H, size, text) {
  const base = Math.min(W, H) * (TEXT_SIZES[size] || TEXT_SIZES.medium);
  const fit = (W * 0.9) / (Math.max(1, [...text].length) * 0.68); // lange tekst kleiner maken zodat hij past
  return Math.max(8, Math.round(Math.min(base, fit)));
}

function runFfmpeg(ffmpegPath, args, opts = {}) {
  return spawn(ffmpegPath, args, { windowsHide: true, ...opts });
}

// Leest duur en of er geluid in zit, door de uitvoer van `ffmpeg -i` te lezen.
function probe(ffmpegPath, file) {
  return new Promise((resolve, reject) => {
    const p = runFfmpeg(ffmpegPath, ['-hide_banner', '-i', file]);
    let err = '';
    p.stderr.on('data', (d) => (err += d.toString()));
    p.on('error', reject);
    p.on('close', () => {
      const m = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (!m) return reject(new Error('Kan dit bestand niet lezen: ' + path.basename(file)));
      const duration = +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
      resolve({
        duration,
        hasVideo: /Stream #.*Video:/.test(err) && !/Video: (mjpeg|png).*attached pic/.test(err),
        hasAudio: /Stream #.*Audio:/.test(err),
      });
    });
  });
}

const num = (x) => Number(x).toFixed(3);

// Overgangen tussen clips (namen van het FFmpeg-filter xfade). Zelfde lijst als in src/renderer/app.js.
const TRANSITIONS = ['fade', 'fadeblack', 'fadewhite', 'dissolve', 'wipeleft', 'wiperight', 'wipeup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown', 'circleopen', 'circleclose', 'radial', 'zoomin'];
const transType = (c) => (c.trans && TRANSITIONS.includes(c.trans.type) ? c.trans.type : null);
// Duur van de overgang naar clip i (0 = harde knip). Nooit langer dan de helft van een van beide clips,
// zodat twee overgangen elkaar niet raken. Zelfde formule als in de preview.
// Lengte van een clip op de tijdlijn (na slow motion / versnellen).
const tlLen = (c) => (c.out - c.in) / fx.speedOf(c);
function transDur(clips, i) {
  if (i <= 0 || !transType(clips[i])) return 0;
  const a = clips[i - 1], b = clips[i];
  return Math.max(0, Math.min(+clips[i].trans.dur || 0, tlLen(a) / 2, tlLen(b) / 2));
}
function videoFades(project, total) {
  const d = Math.min(1, total / 4);
  return { in: project.fadeIn ? d : 0, out: project.fadeOut ? d : 0 };
}

// Bouwt de FFmpeg-argumenten voor de export. `workDir` is een tijdelijke map
// waarin de tekstbestanden en het lettertype staan (zo hoeven we geen paden te escapen).
function buildExport(project, outFile, workDir, fontSrc) {
  const fmt = FORMATS[project.format] || FORMATS.landscape;
  const { w: W, h: H } = fmt;
  const clips = project.clips.filter((c) => c.out - c.in > 0.05);
  if (!clips.length) throw new Error('De tijdlijn is leeg.');
  const clipVol = project.clipVolume ?? 1;

  const args = ['-y', '-hide_banner', '-nostdin'];
  const f = [];
  let total = 0;

  // Lengtes in hele frames, zodat de overgangen precies op een frame vallen.
  const frames = clips.map((c) => Math.max(1, Math.round(tlLen(c) * FPS)));
  const transFrames = clips.map((c, i) => Math.round(transDur(clips, i) * FPS));

  let needIR = false;
  clips.forEach((c, i) => {
    const d = frames[i] / FPS; // lengte op de tijdlijn
    const sp = fx.speedOf(c);
    const src = d * sp; // lengte in het bronbestand
    args.push('-ss', num(c.in), '-t', num(src + 0.1 * sp), '-i', c.path);
    const vfx = fx.videoFx(c).ff(W, H);
    f.push(
      `[${i}:v]trim=duration=${num(src)},setpts=(PTS-STARTPTS)/${sp},` +
        `scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${FPS},` +
        (vfx ? vfx + ',setsar=1,' : '') +
        `format=yuv420p,` +
        `tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames[i]},setpts=PTS-STARTPTS,settb=AVTB[v${i}]`
    );
    if (c.hasAudio) {
      const afx = fx.audioFx(c);
      const fxLines = fx.audioLines(afx.id, `[ab${i}]`, `[ae${i}]`, i);
      if (afx.ir) needIR = true;
      f.push(
        `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `apad=whole_dur=${num(src)},atrim=duration=${num(src)},asetpts=PTS-STARTPTS` +
          (fxLines.length ? `[ab${i}]` : `,anull[ae${i}]`)
      );
      f.push(...fxLines);
      const tempo = fx.atempo(sp);
      f.push(
        `[ae${i}]${tempo ? tempo + ',' : ''}aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
          `apad,atrim=duration=${num(d)},asetpts=PTS-STARTPTS,volume=${clipVol}[a${i}]`
      );
    } else {
      f.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${num(d)},aformat=sample_fmts=fltp[a${i}]`);
    }
  });
  if (needIR) fs.writeFileSync(path.join(workDir, 'ir.wav'), fx.makeImpulse());

  // Clips zonder overgang ertussen worden eerst aan elkaar geplakt (concat);
  // daarna komen de stukken met een overgang (xfade/acrossfade) samen.
  const segs = [];
  clips.forEach((c, i) => {
    if (i === 0 || transFrames[i] > 0) segs.push({ start: i, trans: i ? transFrames[i] : 0, type: i ? transType(c) : null, idx: [i], frames: 0 });
    else segs[segs.length - 1].idx.push(i);
    segs[segs.length - 1].frames += frames[i];
  });
  segs.forEach((s, k) => {
    if (s.idx.length === 1) { s.v = `[v${s.idx[0]}]`; s.a = `[a${s.idx[0]}]`; return; }
    f.push(s.idx.map((i) => `[v${i}][a${i}]`).join('') + `concat=n=${s.idx.length}:v=1:a=1[sv${k}][sa${k}]`);
    s.v = `[sv${k}]`; s.a = `[sa${k}]`;
  });
  let accV = segs[0].v, accA = segs[0].a, accFrames = segs[0].frames;
  for (let k = 1; k < segs.length; k++) {
    const s = segs[k];
    const outV = k === segs.length - 1 ? '[vc]' : `[xv${k}]`;
    const outA = k === segs.length - 1 ? '[ac]' : `[xa${k}]`;
    const td = s.trans / FPS;
    f.push(`${accV}${s.v}xfade=transition=${s.type}:duration=${num(td)}:offset=${num((accFrames - s.trans) / FPS)}${outV}`);
    f.push(`${accA}${s.a}acrossfade=d=${num(td)}:c1=tri:c2=tri,asetpts=N/SR/TB${outA}`);
    accV = outV; accA = outA;
    accFrames += s.frames - s.trans;
  }
  if (segs.length === 1) {
    f.push(`${accV}null[vc]`);
    f.push(`${accA}anull[ac]`);
  }
  total = accFrames / FPS;

  // Teksten
  fs.copyFileSync(fontSrc, path.join(workDir, 'font.ttf'));
  const texts = (project.texts || []).filter((t) => t.text && t.text.trim() && t.end > t.start);
  if (texts.length) {
    const parts = texts.map((t, k) => {
      fs.writeFileSync(path.join(workDir, `t${k}.txt`), t.text.trim(), 'utf8');
      const size = textSize(W, H, t.size, t.text.trim());
      const margin = Math.round(H * 0.08);
      const y =
        t.position === 'top' ? `${margin}` : t.position === 'center' ? '(h-text_h)/2' : `h-text_h-${margin}`;
      const color = /^#[0-9a-f]{6}$/i.test(t.color || '') ? '0x' + t.color.slice(1) : 'white';
      return (
        `drawtext=fontfile=font.ttf:textfile=t${k}.txt:expansion=none:fontsize=${size}:fontcolor=${color}` +
        `:borderw=${Math.max(2, Math.round(size * 0.06))}:bordercolor=black@0.8` +
        `:x=(w-text_w)/2:y=${y}:enable='between(t,${num(t.start)},${num(t.end)})'`
      );
    });
    f.push(`[vc]${parts.join(',')}[vt]`);
  } else {
    f.push('[vc]null[vt]');
  }
  // Hele video laten in- en uitfaden vanuit/naar zwart
  const fades = videoFades(project, total);
  const vf = [];
  if (fades.in) vf.push(`fade=t=in:st=0:d=${num(fades.in)}`);
  if (fades.out) vf.push(`fade=t=out:st=${num(total - fades.out)}:d=${num(fades.out)}`);
  f.push(`[vt]${vf.length ? vf.join(',') : 'null'}[vout]`);

  // Achtergrondmuziek (wordt herhaald als hij korter is dan de video, en vervaagt aan het eind)
  if (project.music && project.music.path) {
    const mi = clips.length;
    args.push('-stream_loop', '-1', '-i', project.music.path);
    const fade = Math.min(2, total / 4);
    f.push(
      `[${mi}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${num(total)},` +
        `asetpts=PTS-STARTPTS,volume=${project.music.volume ?? 0.5},afade=t=out:st=${num(total - fade)}:d=${num(fade)}[m]`
    );
  }

  // Geluidseffecten: elk effect op zijn eigen tijd en volume, gemixt over de rest heen.
  let next = clips.length + (project.music && project.music.path ? 1 : 0);
  const sfx = (project.sfx || []).filter((s) => s.path && s.start < total - 0.01);
  const sfxLabels = sfx.map((s, k) => {
    args.push('-i', s.path);
    const ms = Math.max(0, Math.round(s.start * 1000));
    f.push(
      `[${next++}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `volume=${Number(s.volume ?? 1).toFixed(2)},adelay=${ms}:all=1[s${k}]`
    );
    return `[s${k}]`;
  });

  const mixIn = ['[ac]', ...(project.music && project.music.path ? ['[m]'] : []), ...sfxLabels];
  const af = [];
  if (fades.in) af.push(`afade=t=in:st=0:d=${num(fades.in)}`);
  if (fades.out) af.push(`afade=t=out:st=${num(total - fades.out)}:d=${num(fades.out)}`);
  af.unshift(`apad=whole_dur=${num(total)}`, `atrim=duration=${num(total)}`); // altijd precies even lang als het beeld
  const afs = af.join(',');
  if (mixIn.length > 1) f.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:duration=longest:normalize=0,${afs}[aout]`);
  else f.push(`[ac]${afs}[aout]`);

  fs.writeFileSync(path.join(workDir, 'filter.txt'), f.join(';\n'), 'utf8');
  args.push(
    '-filter_complex_script', 'filter.txt',
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart',
    '-t', num(total),
    outFile
  );
  return { args, total };
}

// Start de export; roept onProgress(0..1) aan. Geeft { promise, cancel } terug.
function exportVideo(ffmpegPath, project, outFile, fontSrc, onProgress) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esmovie-'));
  const { args, total } = buildExport(project, path.resolve(outFile), workDir, fontSrc);
  const p = runFfmpeg(ffmpegPath, args, { cwd: workDir });
  let log = '';
  let cancelled = false;
  const promise = new Promise((resolve, reject) => {
    p.stderr.on('data', (d) => {
      const s = d.toString();
      log = (log + s).slice(-8000);
      const m = s.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (m && onProgress) onProgress(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3])) / total));
    });
    p.on('error', reject);
    p.on('close', (code) => {
      fs.rmSync(workDir, { recursive: true, force: true });
      if (cancelled) {
        fs.rmSync(outFile, { force: true });
        reject(new Error('Export geannuleerd.'));
      } else if (code === 0) resolve(outFile);
      else reject(new Error('Export mislukt.\n\n' + log.split('\n').slice(-12).join('\n')));
    });
  });
  return {
    promise,
    cancel: () => {
      cancelled = true;
      p.kill();
    },
  };
}

module.exports = { probe, buildExport, exportVideo, FORMATS, TEXT_SIZES, textSize, TRANSITIONS, transDur };
