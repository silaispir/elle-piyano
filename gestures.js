// Hand pose recognition and the gesture <-> note mapping.
//
// RIGHT hand picks the note (C major, middle octave):
//   ☝️ index            → Do      ✌️ index+middle         → Re
//   3 fingers           → Mi      4 fingers (thumb in)    → Fa
//   🖐️ all five          → Sol     🤘 index+pinky          → La
//   🤙 thumb+pinky       → Si      👍 thumb only           → high Do
//   ✊ fist              → rest (lift/re-arm, needed to repeat the same note)
// LEFT hand modifies it (no left hand = normal):
//   🖐️ open → +1 octave   ✊ fist → −1 octave   ☝️ index → sharp (#)
//   ✌️ V → +1 octave & #  🤘 rock → −1 octave & #

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.5);

export function fingers(lm) {
  const palm = dist(lm[0], lm[9]) || 1e-3;
  const ext = (tip, pip) => dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]) * 1.12;
  return {
    thumb:
      dist(lm[2], lm[4]) / (dist(lm[2], lm[3]) + dist(lm[3], lm[4])) > 0.85 &&
      dist(lm[4], lm[5]) > palm * 0.45,
    index: ext(8, 6),
    middle: ext(12, 10),
    ring: ext(16, 14),
    pinky: ext(20, 18),
  };
}

export const RIGHT_POSES = [
  { id: 'do', semis: 0, icon: '☝️', text: '1 parmak (işaret)' },
  { id: 're', semis: 2, icon: '✌️', text: '2 parmak' },
  { id: 'mi', semis: 4, icon: '3', text: '3 parmak' },
  { id: 'fa', semis: 5, icon: '4', text: '4 parmak (başparmak içeride)' },
  { id: 'sol', semis: 7, icon: '🖐️', text: '5 parmak, el açık' },
  { id: 'la', semis: 9, icon: '🤘', text: 'işaret + serçe' },
  { id: 'si', semis: 11, icon: '🤙', text: 'başparmak + serçe' },
  { id: 'do2', semis: 12, icon: '👍', text: 'sadece başparmak' },
];
export const POSE_BY_ID = Object.fromEntries(RIGHT_POSES.map((p) => [p.id, p]));

export const LEFT_MODS = [
  { id: 'none', oct: 0, sharp: 0, icon: '', text: '' },
  { id: 'up', oct: 1, sharp: 0, icon: '🖐️', text: 'Sol el açık (üst oktav)' },
  { id: 'down', oct: -1, sharp: 0, icon: '✊', text: 'Sol el yumruk (alt oktav)' },
  { id: 'sharp', oct: 0, sharp: 1, icon: '☝️', text: 'Sol el işaret parmağı (diyez #)' },
  { id: 'upSharp', oct: 1, sharp: 1, icon: '✌️', text: 'Sol el ✌️ (üst oktav + #)' },
  { id: 'downSharp', oct: -1, sharp: 1, icon: '🤘', text: 'Sol el 🤘 (alt oktav + #)' },
];
export const MOD_BY_ID = Object.fromEntries(LEFT_MODS.map((m) => [m.id, m]));

export function classifyRight(lm) {
  const { thumb, index, middle, ring, pinky } = fingers(lm);
  if (!index && !middle && !ring && !pinky) return thumb ? 'do2' : 'rest';
  if (index && !middle && !ring && !pinky) return 'do';
  if (index && middle && !ring && !pinky) return 're';
  if (index && middle && ring && !pinky) return 'mi';
  if (index && middle && ring && pinky) return thumb ? 'sol' : 'fa';
  if (index && !middle && !ring && pinky) return 'la';
  if (!index && !middle && !ring && pinky && thumb) return 'si';
  return null; // unclear pose
}

export function classifyLeft(lm) {
  const { index, middle, ring, pinky } = fingers(lm);
  if (!index && !middle && !ring && !pinky) return 'down';
  if (index && middle && ring && pinky) return 'up';
  if (index && !middle && !ring && !pinky) return 'sharp';
  if (index && middle && !ring && !pinky) return 'upSharp';
  if (index && !middle && !ring && pinky) return 'downSharp';
  return 'none';
}

export const BASE_MIDI = 60; // Do4 (middle C)

export function midiFor(poseId, modId) {
  const p = POSE_BY_ID[poseId];
  const m = MOD_BY_ID[modId] || MOD_BY_ID.none;
  return BASE_MIDI + p.semis + 12 * m.oct + m.sharp;
}

// Find the simplest gesture combo for a MIDI note (left hand "none" preferred).
export function gestureFor(midi) {
  for (const m of LEFT_MODS) {
    for (const p of RIGHT_POSES) {
      if (midiFor(p.id, m.id) === midi) return { pose: p.id, mod: m.id };
    }
  }
  return null;
}

// Split detected hands into the user's right and left hand.
// The camera image is NOT mirrored, so the user's right hand appears on the image's left (smaller x).
// MediaPipe's handedness label assumes a mirrored image, so "Left" means the user's right hand.
export function assignHands(landmarks, handedness, swap) {
  let right = null;
  let left = null;
  if (landmarks.length >= 2) {
    const [a, b] = landmarks;
    [right, left] = a[0].x < b[0].x ? [a, b] : [b, a];
  } else if (landmarks.length === 1) {
    const label = handedness?.[0]?.[0]?.categoryName;
    if (label === 'Right') left = landmarks[0];
    else right = landmarks[0];
  }
  return swap ? { right: left, left: right } : { right, left };
}
