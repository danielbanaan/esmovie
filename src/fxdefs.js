// Esmovie - definities van de clip-effecten (snelheid, beeld, geluid).
// Wordt gedeeld door de editor (preview met CSS) en het hoofdproces (FFmpeg-export),
// zodat preview en export dezelfde lijst en dezelfde instellingen gebruiken.
(function (root) {
  const SPEEDS = [
    { id: 0.25, name: 'Super slow-mo', icon: '🐌' },
    { id: 0.5, name: 'Slow-mo', icon: '🐢' },
    { id: 1, name: 'Normaal', icon: '▶' },
    { id: 1.5, name: 'Iets sneller', icon: '🏃' },
    { id: 2, name: 'Snel', icon: '⏩' },
    { id: 4, name: 'Turbo', icon: '🚀' },
  ];

  // Beeld-effecten. css(local, H) geeft de preview (filter, transform en vignet),
  // ff(W, H) de FFmpeg-filters (op het beeld nadat het op formaat is gebracht).
  const VIDEO = [
    { id: 'none', name: 'Geen', icon: '⭕', css: () => ({}), ff: () => '' },
    { id: 'bw', name: 'Zwart-wit', icon: '⚫', css: () => ({ filter: 'grayscale(1) contrast(1.1)' }), ff: () => 'hue=s=0,eq=contrast=1.1' },
    {
      id: 'oldfilm', name: 'Oude film', icon: '🎞️',
      css: () => ({ filter: 'sepia(0.9) contrast(1.1) brightness(0.95)', vignette: 0.75 }),
      ff: () => 'colorchannelmixer=.354:.692:.170:0:.314:.617:.151:0:.245:.481:.118,eq=contrast=1.1:brightness=-0.03,noise=alls=10:allf=t,vignette=angle=PI/4',
    },
    { id: 'vivid', name: 'Felle kleuren', icon: '🌈', css: () => ({ filter: 'saturate(2.2) contrast(1.15)' }), ff: () => 'eq=saturation=2.2:contrast=1.15' },
    {
      id: 'disco', name: 'Disco', icon: '🪩',
      css: (l) => ({ filter: `hue-rotate(${Math.round((l * 360) % 360)}deg) saturate(1.8)` }),
      ff: () => 'hue=H=2*PI*t:s=1.8',
    },
    { id: 'negative', name: 'Negatief', icon: '🔄', css: () => ({ filter: 'invert(1)' }), ff: () => 'negate' },
    {
      id: 'dream', name: 'Dromerig', icon: '☁️',
      css: (l, H) => ({ filter: `blur(${((5 * H) / 1080).toFixed(2)}px) brightness(1.12) saturate(1.2)` }),
      ff: (W, H) => `gblur=sigma=${(5 * H / 1080).toFixed(2)},eq=brightness=0.06:saturation=1.2`,
    },
    {
      id: 'horror', name: 'Horror', icon: '👻',
      css: () => ({ filter: 'saturate(0.35) contrast(1.35) brightness(0.8)', vignette: 0.95 }),
      ff: () => 'eq=saturation=0.35:contrast=1.35:brightness=-0.1,vignette=angle=PI/3',
    },
    { id: 'mirror', name: 'Spiegelen', icon: '🪞', css: () => ({ transform: 'scaleX(-1)' }), ff: () => 'hflip' },
    {
      id: 'zoom', name: 'Dramatische zoom', icon: '🔍',
      css: () => ({ transform: 'scale(1.4)' }),
      ff: (W, H) => `crop=${even(W / 1.4)}:${even(H / 1.4)},scale=${W}:${H}`,
    },
    {
      id: 'shake', name: 'Aardbeving', icon: '🫨',
      css: (l) => ({
        transform: `translate(${(-5 * Math.sin(l * 37)).toFixed(2)}%, ${(-5 * Math.sin(l * 29 + 1)).toFixed(2)}%) scale(1.1)`,
      }),
      ff: (W, H) =>
        `crop=${even(W / 1.1)}:${even(H / 1.1)}:x='(iw-ow)/2*(1+sin(t*37))':y='(ih-oh)/2*(1+sin(t*29+1))',scale=${W}:${H}`,
    },
  ];

  // Geluid-effecten. ff = FFmpeg-filters (48 kHz stereo in, 48 kHz stereo uit).
  // `ir: true` = gebruikt het nagalm-bestand ir.wav (in de werkmap van FFmpeg).
  const AUDIO = [
    { id: 'none', name: 'Geen', icon: '⭕', ff: '' },
    {
      id: 'cathedral', name: 'Kathedraal', icon: '⛪', ir: true,
      // droog + galm uit een gesimuleerde kerk (ir.wav)
      ff: (inp, out, k) =>
        `${inp}asplit=2[cd${k}][cw${k}];amovie=ir.wav,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[ir${k}];` +
        `[cw${k}][ir${k}]afir[cr${k}];[cd${k}][cr${k}]amix=inputs=2:weights=0.75 0.9:normalize=0:duration=first,alimiter=limit=0.95${out}`,
    },
    {
      id: 'autotune', name: 'Autotune', icon: '🎤',
      // robotiseren op een vaste toon (48000/256 = 187,5 Hz, ongeveer F#) + wat droog geluid en chorus
      ff:
        "asplit=2[ad{k}][aw{k}];[aw{k}]afftfilt=real='hypot(re,im)':imag='0':win_size=1024:overlap=0.75,volume=3.5[ar{k}];" +
        '[ad{k}][ar{k}]amix=inputs=2:weights=0.25 1:normalize=0,chorus=0.6:0.9:40|55:0.4|0.32:0.25|0.4:2|1.3,alimiter=limit=0.95',
    },
    {
      id: 'robot', name: 'Robotstem', icon: '🤖',
      ff: 'aeval=val(ch)*sin(2*PI*55*t)*1.6:c=same,aecho=0.8:0.7:12:0.5,alimiter=limit=0.95',
    },
    { id: 'chipmunk', name: 'Heliumstem', icon: '🐿️', ff: 'asetrate=76800,aresample=48000,atempo=0.625' },
    { id: 'monster', name: 'Monsterstem', icon: '👹', ff: 'asetrate=31200,aresample=48000,atempo=1.5385,volume=1.3' },
    { id: 'echo', name: 'Echo', icon: '🏔️', ff: 'aecho=0.8:0.7:350|700|1050:0.5|0.3|0.15' },
    { id: 'phone', name: 'Telefoon', icon: '📞', ff: 'highpass=f=400,lowpass=f=3000,acrusher=bits=10:mix=0.4,volume=1.6,alimiter=limit=0.95' },
    { id: 'underwater', name: 'Onder water', icon: '🫧', ff: 'lowpass=f=450,lowpass=f=450,vibrato=f=3:d=0.4,volume=1.8,alimiter=limit=0.95' },
    { id: 'loud', name: 'Keihard', icon: '📢', ff: 'volume=6,acrusher=bits=6:mix=0.5,alimiter=limit=0.9' },
  ];

  function even(x) {
    return Math.max(2, Math.round(x / 2) * 2);
  }
  const speedOf = (c) => {
    const s = Number(c && c.fx && c.fx.speed);
    return s > 0 ? s : 1;
  };
  const videoFx = (c) => VIDEO.find((v) => v.id === (c && c.fx && c.fx.video)) || VIDEO[0];
  const audioFx = (c) => AUDIO.find((a) => a.id === (c && c.fx && c.fx.audio)) || AUDIO[0];

  // atempo werkt per stap tussen 0,5 en 2; kleinere/grotere snelheden in stappen.
  function atempo(s) {
    const parts = [];
    while (s < 0.5 - 1e-9) { parts.push(0.5); s /= 0.5; }
    while (s > 2 + 1e-9) { parts.push(2); s /= 2; }
    if (Math.abs(s - 1) > 1e-6) parts.push(s);
    return parts.map((p) => `atempo=${p.toFixed(4)}`).join(',');
  }

  // Filterregels die het geluid-effect toepassen: van label `inp` naar label `out`.
  // Geeft een lijst regels terug (voor een filter_complex) of [] als er geen effect is.
  function audioLines(id, inp, out, k) {
    const a = AUDIO.find((x) => x.id === id);
    if (!a || !a.ff) return [];
    if (typeof a.ff === 'function') return [a.ff(inp, out, k)];
    const body = a.ff.replace(/\{k\}/g, k);
    // een effect dat met asplit begint heeft de invoer-label direct nodig
    return [`${inp}${body}${out}`];
  }

  // Maakt een impulsrespons (WAV, 48 kHz stereo, 16 bit) van een grote kerk:
  // ruis die in ~4 seconden uitsterft, met een paar vroege reflecties.
  function makeImpulse() {
    const sr = 48000, secs = 4.2, n = Math.round(sr * secs);
    const data = Buffer.alloc(44 + n * 4);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    const early = [0.021, 0.037, 0.053, 0.071, 0.097];
    for (let i = 0; i < n; i++) {
      const tt = i / sr;
      const env = tt < 0.03 ? 0 : Math.exp(-(tt - 0.03) * 1.65) * Math.min(1, (tt - 0.03) / 0.04);
      for (let ch = 0; ch < 2; ch++) {
        let v = rnd() * env * 0.11;
        for (const e of early) if (Math.abs(tt - e - ch * 0.004) < 0.5 / sr) v += 0.25;
        data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), 44 + (i * 2 + ch) * 2);
      }
    }
    data.write('RIFF', 0); data.writeUInt32LE(36 + n * 4, 4); data.write('WAVE', 8);
    data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
    data.writeUInt32LE(sr, 24); data.writeUInt32LE(sr * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34);
    data.write('data', 36); data.writeUInt32LE(n * 4, 40);
    return data;
  }

  const api = { SPEEDS, VIDEO, AUDIO, speedOf, videoFx, audioFx, atempo, audioLines, makeImpulse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FxDefs = api;
})(typeof window !== 'undefined' ? window : globalThis);
