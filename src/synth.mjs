import fs from 'node:fs';
import path from 'node:path';

/**
 * Generate a 16-bit mono PCM WAV buffer from a sample callback f(t, progress) -> [-1, 1].
 */
export function renderWav(durationSec, sampleFn, sampleRate = 22050) {
  const numSamples = Math.max(1, Math.floor(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20);  // PCM format
  buffer.writeUInt16LE(1, 22);  // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32);  // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const progress = i / numSamples;
    const fadeOut = progress > 0.88 ? (1 - progress) / 0.12 : 1;
    const fadeIn = progress < 0.015 ? progress / 0.015 : 1;
    let val = sampleFn(t, progress) * fadeIn * fadeOut;
    if (val > 0.98) val = 0.98;
    if (val < -0.98) val = -0.98;
    buffer.writeInt16LE(Math.round(val * 32767), 44 + i * 2);
  }
  return buffer;
}

const saw = (freq, t) => 2 * ((t * freq) % 1) - 1;
const square = (freq, t) => (Math.sin(2 * Math.PI * freq * t) >= 0 ? 1 : -1);
const sine = (freq, t) => Math.sin(2 * Math.PI * freq * t);

let noiseSeed = 1337;
const noise = () => {
  noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
  return (noiseSeed / 0xffffffff) * 2 - 1;
};

export const BUILTIN_SOUND_DEFS = [
  {
    id: 'builtin-airhorn',
    title: 'MLG Airhorn',
    category: 'Hype',
    tags: 'airhorn,hype,horn,mlg',
    durationSec: 1.15,
    render: (t, p) => {
      const env = p < 0.25 || (p > 0.3 && p < 0.55) || p > 0.6 ? 0.85 : 0.05;
      return (saw(440, t) * 0.4 + saw(554.37, t) * 0.35 + saw(659.25, t) * 0.25) * env * 0.65;
    },
  },
  {
    id: 'builtin-vine-boom',
    title: 'Dramatic Bass Boom',
    category: 'Meme',
    tags: 'boom,bass,vine,dramatic',
    durationSec: 1.1,
    render: (t, p) => {
      const freq = 140 * Math.exp(-t * 4.5) + 42;
      const env = Math.exp(-t * 2.8);
      return Math.tanh(sine(freq, t) * 2.4) * env * 0.85;
    },
  },
  {
    id: 'builtin-level-up',
    title: 'Level Up Chime',
    category: 'Gaming',
    tags: 'level,rpg,win,chime',
    durationSec: 0.9,
    render: (t, p) => {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      const idx = Math.min(3, Math.floor(p * 4));
      const localP = (p * 4) % 1;
      return (sine(notes[idx], t) * 0.7 + square(notes[idx] * 2, t) * 0.12) * Math.exp(-localP * 3.5) * 0.7;
    },
  },
  {
    id: 'builtin-cash-register',
    title: 'Cha-Ching Coins',
    category: 'Alerts',
    tags: 'money,coins,cash,sub',
    durationSec: 0.8,
    render: (t, p) => {
      const f = p < 0.28 ? 1318.5 : 1975.5;
      const env = p < 0.28 ? Math.exp(-p * 12) : Math.exp(-(p - 0.28) * 5);
      return (sine(f, t) * 0.65 + sine(f * 2.01, t) * 0.35) * env * 0.7;
    },
  },
  {
    id: 'builtin-sad-trombone',
    title: 'Sad Trombone Fail',
    category: 'Meme',
    tags: 'fail,sad,trombone,wah',
    durationSec: 1.8,
    render: (t, p) => {
      const steps = [311.13, 293.66, 277.18, 261.63];
      const idx = p < 0.22 ? 0 : p < 0.44 ? 1 : p < 0.66 ? 2 : 3;
      const f = idx === 3 ? steps[3] - (p - 0.66) * 55 + Math.sin(t * 28) * 4 : steps[idx];
      return (saw(f, t) * 0.45 + sine(f, t) * 0.4) * 0.55;
    },
  },
  {
    id: 'builtin-bonk',
    title: 'Cartoon Bonk',
    category: 'Meme',
    tags: 'bonk,cartoon,hit,funny',
    durationSec: 0.4,
    render: (t) => {
      const f = 320 * Math.exp(-t * 9) + 110;
      return sine(f, t) * Math.exp(-t * 10) * 0.9;
    },
  },
  {
    id: 'builtin-alert-siren',
    title: 'Stream Alert Siren',
    category: 'Alerts',
    tags: 'siren,alarm,raid,alert',
    durationSec: 1.3,
    render: (t) => {
      const f = 680 + Math.sin(t * 14) * 240;
      return (saw(f, t) * 0.35 + sine(f, t) * 0.45) * 0.55;
    },
  },
  {
    id: 'builtin-victory',
    title: 'Victory Fanfare',
    category: 'Gaming',
    tags: 'victory,win,gg,fanfare',
    durationSec: 1.4,
    render: (t, p) => {
      const seq = [523.25, 523.25, 523.25, 659.25, 783.99];
      const idx = p < 0.14 ? 0 : p < 0.28 ? 1 : p < 0.42 ? 2 : p < 0.62 ? 3 : 4;
      const f = seq[idx];
      return (saw(f, t) * 0.25 + sine(f, t) * 0.55 + sine(f * 1.5, t) * 0.2) * 0.65;
    },
  },
  {
    id: 'builtin-laser',
    title: 'Sci-Fi Laser Zap',
    category: 'Gaming',
    tags: 'laser,scifi,pew,zap',
    durationSec: 0.45,
    render: (t) => {
      const f = 1400 * Math.exp(-t * 8) + 120;
      return (square(f, t) * 0.35 + sine(f, t) * 0.45) * Math.exp(-t * 5) * 0.7;
    },
  },
  {
    id: 'builtin-rimshot',
    title: 'Ba Dum Tss',
    category: 'Reaction',
    tags: 'joke,rimshot,drums,comedy',
    durationSec: 1.0,
    render: (t, p) => {
      if (p < 0.18) return sine(140 * Math.exp(-t * 10), t) * Math.exp(-t * 14) * 0.85;
      if (p > 0.22 && p < 0.38) return (sine(180, t) * 0.5 + noise() * 0.5) * Math.exp(-(t - 0.22) * 18) * 0.7;
      if (p > 0.45) return noise() * Math.exp(-(t - 0.45) * 6.5) * 0.5;
      return 0;
    },
  },
  {
    id: 'builtin-buzzer',
    title: 'Wrong Answer Buzzer',
    category: 'Reaction',
    tags: 'wrong,buzzer,nope,error',
    durationSec: 0.75,
    render: (t) => (saw(145, t) * 0.45 + square(151, t) * 0.35) * 0.55,
  },
  {
    id: 'builtin-ping',
    title: 'Clean Chat Ping',
    category: 'Alerts',
    tags: 'ping,notification,chat,ding',
    durationSec: 0.5,
    render: (t) => (sine(880, t) * 0.6 + sine(1318.5, t) * 0.3) * Math.exp(-t * 7) * 0.75,
  },
];

export function ensureBuiltinSounds(audioDir) {
  fs.mkdirSync(audioDir, { recursive: true });
  const results = [];
  for (const def of BUILTIN_SOUND_DEFS) {
    const filename = `${def.id}.wav`;
    const filePath = path.join(audioDir, filename);
    if (!fs.existsSync(filePath)) {
      const wav = renderWav(def.durationSec, def.render);
      fs.writeFileSync(filePath, wav);
    }
    results.push({
      id: def.id,
      title: def.title,
      category: def.category,
      tags: def.tags,
      filename,
      duration_ms: Math.round(def.durationSec * 1000),
      mime_type: 'audio/wav',
    });
  }
  return results;
}
