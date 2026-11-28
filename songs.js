// Song data + note parsing. Notes are MIDI numbers (C4 = 60).
// Accepted note formats (space separated, optional ":duration" in beats):
//   letters:  C4 D#4 Bb3 E5:2
//   Turkish:  Do Re Mi Fa# Sol5 La3 Sib4:2   (octave defaults to 4)
//   ignored:  | - _ R  (bar lines / rests)

export const NAMES_TR = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const LETTER_PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const SOLFEGE_PC = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };

export function noteName(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${NAMES_TR[pc]}${oct}`;
}

function accidental(s) {
  if (!s) return 0;
  return s === '#' || s === '♯' ? 1 : -1;
}

export function parseNotes(text) {
  const notes = [];
  const errors = [];
  for (const raw of text.split(/[\s,]+/)) {
    const tok = raw.trim();
    if (!tok || /^[|\-_rR]+$/.test(tok)) continue;
    let m = tok.match(/^(do|re|mi|fa|sol|la|si)(#|b|♯|♭)?(\d)?(?::([\d.]+))?$/i);
    if (m) {
      const oct = m[3] ? +m[3] : 4;
      notes.push({ midi: 12 * (oct + 1) + SOLFEGE_PC[m[1].toLowerCase()] + accidental(m[2]), dur: m[4] ? +m[4] : 1 });
      continue;
    }
    m = tok.match(/^([a-g])(#|b|♯|♭)?(\d)(?::([\d.]+))?$/i);
    if (m) {
      notes.push({ midi: 12 * (+m[3] + 1) + LETTER_PC[m[1].toLowerCase()] + accidental(m[2]), dur: m[4] ? +m[4] : 1 });
      continue;
    }
    errors.push(tok);
  }
  return { notes, errors };
}

// Public-domain melodies to practise with.
export const BUILTIN_SONGS = [
  {
    id: 'ode',
    name: 'Neşeye Övgü (Beethoven)',
    tempo: 100,
    notes: `Mi Mi Fa Sol Sol Fa Mi Re Do Do Re Mi Mi:1.5 Re:0.5 Re:2
            Mi Mi Fa Sol Sol Fa Mi Re Do Do Re Mi Re:1.5 Do:0.5 Do:2`,
  },
  {
    id: 'twinkle',
    name: 'Küçük Yıldız (Twinkle Twinkle)',
    tempo: 100,
    notes: `Do Do Sol Sol La La Sol:2 Fa Fa Mi Mi Re Re Do:2
            Sol Sol Fa Fa Mi Mi Re:2 Sol Sol Fa Fa Mi Mi Re:2
            Do Do Sol Sol La La Sol:2 Fa Fa Mi Mi Re Re Do:2`,
  },
  {
    id: 'jacques',
    name: 'Frère Jacques',
    tempo: 110,
    notes: `Do Re Mi Do Do Re Mi Do Mi Fa Sol:2 Mi Fa Sol:2
            Sol:0.5 La:0.5 Sol:0.5 Fa:0.5 Mi Do Sol:0.5 La:0.5 Sol:0.5 Fa:0.5 Mi Do
            Do Sol3 Do:2 Do Sol3 Do:2`,
  },
  {
    id: 'birthday',
    name: 'İyi ki Doğdun',
    tempo: 100,
    notes: `Sol:0.75 Sol:0.25 La Sol Do5 Si:2
            Sol:0.75 Sol:0.25 La Sol Re5 Do5:2
            Sol:0.75 Sol:0.25 Sol5 Mi5 Do5 Si La:2
            Fa5:0.75 Fa5:0.25 Mi5 Do5 Re5 Do5:2`,
  },
];

const STORE_KEY = 'elle-piyano-songs';

export function loadCustomSongs() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) || [];
  } catch {
    return [];
  }
}

export function saveCustomSongs(list) {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}
