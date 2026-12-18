// Esmovie - voice-over via ElevenLabs (tekst naar spraak)
// De API-sleutel blijft in het hoofdproces: versleuteld opgeslagen met Electron safeStorage
// (op Windows via DPAPI, gekoppeld aan je Windows-account) en nooit naar het venster gestuurd.
const { app, net, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

const API = process.env.ESMOVIE_ELEVENLABS_API || 'https://api.elevenlabs.io'; // env alleen voor tests
const keyFile = () => path.join(app.getPath('userData'), 'elevenlabs.key');
const voiceDir = () => path.join(app.getPath('userData'), 'Voice-overs');

// Modellen die Nederlands spreken; gebruikt als de lijst van ElevenLabs niet op te halen is.
const FALLBACK_MODELS = [
  { id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2' },
  { id: 'eleven_v3', name: 'Eleven v3' },
  { id: 'eleven_flash_v2_5', name: 'Eleven Flash v2.5' },
];

// ---------- Sleutel ----------
function saveKey(key) {
  key = String(key || '').trim();
  if (!key) return clearKey();
  const enc = safeStorage.isEncryptionAvailable();
  const data = enc ? safeStorage.encryptString(key) : Buffer.from(key, 'utf8');
  fs.mkdirSync(path.dirname(keyFile()), { recursive: true });
  fs.writeFileSync(keyFile(), Buffer.concat([Buffer.from(enc ? 'E1' : 'P1'), data]));
}
function readKey() {
  try {
    const buf = fs.readFileSync(keyFile());
    const tag = buf.subarray(0, 2).toString();
    const data = buf.subarray(2);
    return tag === 'E1' ? safeStorage.decryptString(data) : data.toString('utf8');
  } catch {
    return null;
  }
}
function clearKey() {
  fs.rmSync(keyFile(), { force: true });
}
function hasKey() {
  return !!readKey();
}
function mask(k) {
  return k ? k.slice(0, 4) + '…' + k.slice(-4) : '';
}

// ---------- API ----------
async function call(pathname, opts = {}, key = readKey()) {
  if (!key) throw new Error('Vul eerst je ElevenLabs API-sleutel in.');
  let res;
  try {
    res = await net.fetch(API + pathname, {
      ...opts,
      headers: { 'xi-api-key': key, Accept: opts.accept || 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch (err) {
    throw new Error('Geen verbinding met ElevenLabs. Controleer je internet. (' + err.message + ')');
  }
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      const d = j.detail || j;
      detail = typeof d === 'string' ? d : d.message || d.status || JSON.stringify(d);
      if (d.status === 'quota_exceeded') res.quota = true;
    } catch {}
    if (res.status === 401) throw new Error('De API-sleutel klopt niet of heeft geen toegang tot tekst-naar-spraak. ' + detail);
    if (res.quota || res.status === 402) throw new Error('Je ElevenLabs-tegoed is op voor deze maand. ' + detail);
    if (res.status === 429) throw new Error('ElevenLabs is even druk (te veel verzoeken). Probeer het zo opnieuw.');
    throw new Error(`ElevenLabs gaf een fout (${res.status}). ${detail}`);
  }
  return res;
}

async function testKey(key) {
  // /v1/voices werkt ook met sleutels die alleen tekst-naar-spraak mogen
  const res = await call('/v1/voices', {}, String(key || '').trim());
  await res.json();
  return true;
}

async function voices() {
  const j = await (await call('/v1/voices')).json();
  return (j.voices || [])
    .map((v) => ({
      id: v.voice_id,
      name: v.name,
      category: v.category === 'premade' ? 'Standaardstemmen' : 'Mijn stemmen',
      desc: [v.labels?.gender, v.labels?.age, v.labels?.accent, v.labels?.description || v.labels?.descriptive, v.labels?.use_case]
        .filter(Boolean)
        .join(', '),
      preview: v.preview_url || null,
    }))
    .sort((a, b) => (a.category === b.category ? a.name.localeCompare(b.name) : a.category === 'Mijn stemmen' ? -1 : 1));
}

async function models() {
  try {
    const list = await (await call('/v1/models')).json();
    const tts = list
      .filter((m) => m.can_do_text_to_speech && !/turbo_v2/.test(m.model_id) && m.model_id !== 'eleven_flash_v2' && m.model_id !== 'eleven_monolingual_v1' && m.model_id !== 'eleven_multilingual_v1')
      .map((m) => ({ id: m.model_id, name: m.name || m.model_id, nl: (m.languages || []).some((l) => l.language_id === 'nl') }));
    return tts.length ? tts : FALLBACK_MODELS;
  } catch {
    return FALLBACK_MODELS;
  }
}

async function account() {
  try {
    const s = await (await call('/v1/user/subscription')).json();
    return { used: s.character_count, limit: s.character_limit, tier: s.tier };
  } catch {
    return null;
  }
}

function safeName(text) {
  const words = String(text).replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').trim().split(/\s+/).slice(0, 6).join(' ');
  return (words || 'voice-over').slice(0, 50);
}

// Maakt een mp3 in %APPDATA%/Esmovie/Voice-overs en geeft het pad terug.
async function generate({ text, voiceId, voiceName, modelId, speed, stability, language }) {
  text = String(text || '').trim();
  if (!text) throw new Error('Typ eerst de tekst die ingesproken moet worden.');
  if (!voiceId) throw new Error('Kies een stem.');
  const body = {
    text,
    model_id: modelId || 'eleven_multilingual_v2',
    voice_settings: {
      stability: Math.min(1, Math.max(0, Number(stability ?? 0.5))),
      similarity_boost: 0.75,
      style: 0,
      use_speaker_boost: true,
      speed: Math.min(1.2, Math.max(0.7, Number(speed ?? 1))),
    },
  };
  if (language) body.language_code = language;
  const res = await call(`/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    body: JSON.stringify(body),
    accept: 'audio/mpeg',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 200) throw new Error('ElevenLabs gaf geen geluid terug.');
  const dir = voiceDir();
  fs.mkdirSync(dir, { recursive: true });
  const base = `${safeName(text)}${voiceName ? ' - ' + safeName(voiceName) : ''}`;
  let name = base + '.mp3';
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base} (${i}).mp3`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, buf);
  return file;
}

module.exports = { saveKey, readKey, clearKey, hasKey, mask, testKey, voices, models, account, generate, voiceDir };
