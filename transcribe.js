// Melody extraction from audio, entirely in the browser.
// Pipeline: decode → mono, band-limited to the melody range, resampled to 11 kHz
//           → YIN pitch per 23 ms frame → smoothing → note segmentation (pitch changes + energy onsets)
//           → octave folding into the playable range → "Mi4:0.5 Sol4:1 …" text.
import { noteName } from './songs.js';

const SR = 11025;
const W = 512; // analysis window (46 ms)
const HOP = 256; // 23 ms
const TAU_MIN = Math.floor(SR / 1100);
const TAU_MAX = Math.floor(SR / 75);
const HOP_SEC = HOP / SR;
const MIN_NOTE_SEC = 0.08;
const BEAT_SEC = 60 / 100; // songs are stored at 100 bpm

export async function decodeAudio(arrayBuffer) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    return await ctx.decodeAudioData(arrayBuffer);
  } finally {
    ctx.close();
  }
}

async function prepare(buffer, start, end) {
  const stop = Math.min(end, buffer.duration);
  const dur = Math.max(0.5, stop - start);
  const off = new OfflineAudioContext(1, Math.ceil(dur * SR), SR);
  const src = off.createBufferSource();
  src.buffer = buffer;
  const hp = off.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 110; // drop bass / kick
  const lp = off.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400; // drop cymbals / hiss
  src.connect(hp).connect(lp).connect(off.destination);
  src.start(0, start, dur);
  const rendered = await off.startRendering();
  return { samples: rendered.getChannelData(0), seconds: dur };
}

// YIN (de Cheveigné & Kawahara) for one frame. Returns tau (lag) and confidence 0..1.
function yin(x, off, d, cm) {
  for (let tau = 1; tau <= TAU_MAX; tau++) {
    let s = 0;
    for (let i = 0; i < W; i++) {
      const v = x[off + i] - x[off + i + tau];
      s += v * v;
    }
    d[tau] = s;
  }
  let run = 0;
  for (let tau = 1; tau <= TAU_MAX; tau++) {
    run += d[tau];
    cm[tau] = run > 0 ? (d[tau] * tau) / run : 1;
  }
  let best = -1;
  for (let tau = TAU_MIN; tau < TAU_MAX; tau++) {
    if (cm[tau] < 0.15) {
      while (tau + 1 < TAU_MAX && cm[tau + 1] < cm[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    let mv = Infinity;
    for (let tau = TAU_MIN; tau < TAU_MAX; tau++) {
      if (cm[tau] < mv) {
        mv = cm[tau];
        best = tau;
      }
    }
  }
  const a = cm[best - 1];
  const b = cm[best];
  const c = cm[best + 1];
  const den = a + c - 2 * b;
  const shift = den ? (a - c) / (2 * den) : 0;
  return { tau: best + Math.max(-1, Math.min(1, shift)), conf: 1 - b };
}

function median(arr) {
  const s = arr.slice().sort((p, q) => p - q);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

export async function transcribeBuffer(buffer, { start = 0, end = Infinity, onProgress = () => {} } = {}) {
  const { samples: x, seconds } = await prepare(buffer, start, end);
  const n = Math.max(0, Math.floor((x.length - W - TAU_MAX - 1) / HOP));
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const off = i * HOP;
    for (let j = 0; j < W; j++) s += x[off + j] * x[off + j];
    rms[i] = Math.sqrt(s / W);
  }
  const sorted = Array.from(rms).sort((p, q) => p - q);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] || 0;
  const gate = Math.max(0.003, p90 * 0.12);

  // 1) raw pitch track (MIDI, NaN = unvoiced)
  const raw = new Float32Array(n).fill(NaN);
  const d = new Float32Array(TAU_MAX + 2);
  const cm = new Float32Array(TAU_MAX + 2);
  for (let i = 0; i < n; i++) {
    if (rms[i] >= gate) {
      const { tau, conf } = yin(x, i * HOP, d, cm);
      const f = SR / tau;
      if (conf > 0.75 && f > 70 && f < 1100) raw[i] = 69 + 12 * Math.log2(f / 440);
    }
    if (i % 400 === 0) {
      onProgress(i / n);
      await new Promise((r) => setTimeout(r));
    }
  }
  onProgress(1);

  // 2) median smoothing over voiced neighbours
  const sm = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(raw[i])) continue;
    const win = [];
    for (let k = -2; k <= 2; k++) if (!Number.isNaN(raw[i + k])) win.push(raw[i + k]);
    sm[i] = median(win);
  }

  // 3) segmentation with hysteresis (new pitch must hold 3 frames) + energy onsets for repeated notes
  const notes = [];
  let cur = null;
  let cand = null;
  let candCount = 0;
  const finish = (note) => {
    const len = (note.end - note.start + 1) * HOP_SEC;
    if (len >= MIN_NOTE_SEC) notes.push({ midi: note.midi, start: note.start * HOP_SEC, len });
  };
  for (let i = 0; i < n; i++) {
    const m = sm[i];
    if (Number.isNaN(m)) {
      if (cur && i - cur.end > 3) {
        finish(cur);
        cur = null;
      }
      cand = null;
      continue;
    }
    const r = Math.round(m);
    if (cur && r === cur.midi) {
      // re-attack of the same pitch: energy jumps up from a recent dip
      const prevMin = Math.min(rms[i - 1] ?? Infinity, rms[i - 2] ?? Infinity, rms[i - 3] ?? Infinity, rms[i - 4] ?? Infinity);
      const onset = rms[i] > prevMin * 1.3 && rms[i] > (rms[i - 1] ?? 0) * 1.08 && rms[i] > gate * 2 && i - cur.start > 6;
      if (onset) {
        cur.end = i - 1;
        finish(cur);
        cur = { midi: r, start: i, end: i };
      } else {
        cur.end = i;
      }
      cand = null;
      continue;
    }
    if (cand === r) candCount++;
    else {
      cand = r;
      candCount = 1;
    }
    if (candCount >= 3) {
      if (cur) {
        cur.end = Math.min(cur.end, i - 3);
        finish(cur);
      }
      cur = { midi: r, start: i - 2, end: i };
      cand = null;
    }
  }
  if (cur) finish(cur);

  // 4) octave folding: centre the melody around Sol4 and keep every note inside Do3..Do#6
  if (notes.length) {
    const med = median(notes.map((nt) => nt.midi));
    const shift = 12 * Math.round((67 - med) / 12);
    for (const nt of notes) {
      nt.midi += shift;
      while (nt.midi < 48) nt.midi += 12;
      while (nt.midi > 85) nt.midi -= 12;
    }
  }

  // 5) tempo from the typical note spacing, then durations in beats (inter-onset interval)
  const iois = notes.map((nt, i) => (i + 1 < notes.length ? notes[i + 1].start - nt.start : nt.len));
  const beatSec = Math.min(1.5, Math.max(0.3, median(iois) || BEAT_SEC));
  const tempo = Math.round(60 / beatSec);
  const parts = notes.map((nt, i) => {
    const beats = Math.min(4, Math.max(0.25, Math.round((iois[i] / beatSec) * 4) / 4));
    return beats === 1 ? noteName(nt.midi) : `${noteName(nt.midi)}:${beats}`;
  });
  const lines = [];
  for (let i = 0; i < parts.length; i += 8) lines.push(parts.slice(i, i + 8).join(' '));
  return { text: lines.join('\n'), count: notes.length, seconds, notes, tempo };
}
