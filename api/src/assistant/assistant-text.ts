// Text helpers for the "Precon" assistant: cleaning a spoken or typed question, Tamil script
// handling, and loose name matching (a name heard in Tamil is written in Tamil script, but
// the people and leads in the CRM are stored in English letters). Pure, so it's unit tested.

export type AssistantLang = 'en' | 'ta';

const TAMIL_RE = /[஀-௿]/;

/** True when the text has any Tamil script in it. */
export const hasTamil = (text: string) => TAMIL_RE.test(text);

/**
 * "Hey Precon, how many calls today?" -> "how many calls today?". Also the Tamil
 * "ஹே ப்ரீகான்" and the spellings speech recognition tends to produce for it.
 */
const WAKE_WORDS = [
  /^\s*(hey|hi|hai|hello|ok|okay|ஹே|ஹாய்|ஹலோ)[\s,.!]*(precon|pre con|pree con|precorn|preekon|prekon|ப்ரீகான்|பிரீகான்|ப்ரிகான்|பிரிகான்|ப்ரீகோன்|ப்ரீ கான்)[\s,.!:?-]*/i,
  /^\s*(precon|ப்ரீகான்|பிரீகான்)[\s,.!:-]+/i,
];

export function stripWakeWord(text: string): string {
  let t = text;
  for (const re of WAKE_WORDS) t = t.replace(re, '');
  return t.trim();
}

/**
 * Lower case, punctuation to spaces (keeping Tamil letters, digits and "/" "-" inside dates),
 * single spaces. "Kavya's calls, today?" -> "kavyas calls today".
 */
export function normalise(text: string): string {
  return stripWakeWord(text)
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s/-]/gu, ' ')
    .replace(/(\D)-|-(\D)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

export const tokens = (text: string) => normalise(text).split(' ').filter(Boolean);

// --- Tamil script -> rough English letters -------------------------------------------

const VOWELS: Record<string, string> = {
  'அ': 'a', 'ஆ': 'aa', 'இ': 'i', 'ஈ': 'ii', 'உ': 'u', 'ஊ': 'uu', 'எ': 'e', 'ஏ': 'e', 'ஐ': 'ai', 'ஒ': 'o', 'ஓ': 'o', 'ஔ': 'au',
};
const CONSONANTS: Record<string, string> = {
  'க': 'k', 'ங': 'ng', 'ச': 's', 'ஞ': 'ny', 'ட': 't', 'ண': 'n', 'த': 'th', 'ந': 'n', 'ப': 'p', 'ம': 'm', 'ய': 'y', 'ர': 'r',
  'ல': 'l', 'வ': 'v', 'ழ': 'zh', 'ள': 'l', 'ற': 'r', 'ன': 'n', 'ஜ': 'j', 'ஷ': 'sh', 'ஸ': 's', 'ஹ': 'h', 'ஶ': 'sh',
};
const SIGNS: Record<string, string> = {
  'ா': 'aa', 'ி': 'i', 'ீ': 'ii', 'ு': 'u', 'ூ': 'uu', 'ெ': 'e', 'ே': 'e', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au', '்': '',
};

/** "கவ்யா" -> "kavyaa", "ஃபாலோ" -> "faalo" (long e/o read as English e/o: "கணேஷ்" -> "kanesh"). Other characters pass through. */
export function tamilToLatin(text: string): string {
  let out = '';
  const chars = Array.from(text); // code points: one Tamil letter or sign each
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === 'ஃ') {
      // Aytham before ப is how Tamil writes "f".
      if (chars[i + 1] === 'ப') {
        out += 'f';
        i++;
        const sign = chars[i + 1];
        if (sign !== undefined && sign in SIGNS) {
          out += SIGNS[sign];
          i++;
        } else out += 'a';
      }
      continue;
    }
    if (c in VOWELS) {
      out += VOWELS[c];
      continue;
    }
    if (c in CONSONANTS) {
      out += CONSONANTS[c];
      const sign = chars[i + 1];
      if (sign !== undefined && sign in SIGNS) {
        out += SIGNS[sign];
        i++;
      } else out += 'a'; // a consonant on its own carries "a"
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * A spelling-proof key for comparing names: Tamil letters become English ones, then the
 * differences English spellings of Indian names don't agree on are folded away
 * (aa/a, ee/i, th/t, dh/d, sh/s, k/g, p/b, ch/s, doubled letters). "Meena" and "மீனா"
 * both give "mina"; "Ganesh" and "கணேஷ்" both give "kanes".
 */
export function soundKey(word: string): string {
  let w = tamilToLatin(word.toLowerCase()).replace(/[^a-z]/g, '');
  w = w
    .replace(/ksh/g, 'ks')
    .replace(/zh/g, 'l')
    .replace(/ch/g, 's')
    .replace(/kh/g, 'k')
    .replace(/sh/g, 's')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/gh/g, 'g')
    .replace(/jh/g, 'j')
    .replace(/h/g, '')
    .replace(/ee|ii|ie/g, 'i')
    .replace(/oo|uu|ou/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/[cq]/g, 'k')
    .replace(/g/g, 'k')
    .replace(/b/g, 'p')
    .replace(/d/g, 't')
    .replace(/j/g, 's')
    .replace(/z/g, 's')
    .replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1');
  return w;
}

/** The consonants only: a looser key for when Tamil adds vowels between letters ("பிரியா" ~ "Priya"). */
export const skeletonKey = (word: string) => {
  const k = soundKey(word);
  return k.slice(0, 1) + k.slice(1).replace(/[aeiouy]/g, '');
};

/** Endings a name picks up in a sentence: "Kavya's", "Kavya oda", "கவ்யாவின்", "கவ்யாவுக்கு". */
const NAME_SUFFIX_KEYS = new Set(
  ['s', 'oda', 'ote', 'ota', 'otu', 'ku', 'kku', 'uku', 'ukku', 'vin', 'vutaiya', 'vuku', 'vota', 'in', 'utaiya', 'itam', 'vitam', 'al', 'val', 'yin', 'yuku', 'yota', 'yutaiya'].map(
    (s) => s.replace(/(.)\1+/g, '$1'),
  ),
);

/** Edit distance (insert, delete, change one letter). */
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** Endings dropped before a loose comparison ("பிரசாந்தோட", "Prasathukku"). Longest first. */
const LOOSE_SUFFIXES = ['utaiya', 'ukku', 'kitta', 'vota', 'otu', 'ota', 'uku', 'ku', 'in', 'ai', 'u', 's'];

/** Does a word from the question name `name` (one word of a person's or lead's name)? */
export function wordMatchesName(word: string, name: string): boolean {
  const w = soundKey(word);
  const n = soundKey(name);
  if (n.length < 3 || w.length < 3) return false;
  if (w === n) return true;
  if (w.startsWith(n) && NAME_SUFFIX_KEYS.has(w.slice(n.length))) return true;
  // Tamil often puts a vowel inside a cluster ("பிரியா" for Priya): compare consonants, same first letter.
  if (hasTamil(word)) {
    const ws = skeletonKey(word);
    const ns = skeletonKey(name);
    if (ns.length >= 2 && (ws === ns || (ws.startsWith(ns) && ws.length - ns.length <= 3))) return true;
  }
  return looselyMatches(w, n);
}

/**
 * Spelling variants and what speech recognition hears: one consonant more, fewer or different
 * ("பிரசாந்த்" / "Prashanth" for Prasath), with or without an ending. Only for longer names, and
 * the first letter must agree, so short different names never collide.
 */
function looselyMatches(w: string, n: string): boolean {
  const skel = (k: string) => k.slice(0, 1) + k.slice(1).replace(/[aeiouy]/g, '');
  const ns = skel(n);
  if (ns.length < 4 || n.length < 5) return false;
  const bases = [w, ...LOOSE_SUFFIXES.filter((sfx) => w.endsWith(sfx) && w.length - sfx.length >= 4).map((sfx) => w.slice(0, -sfx.length))];
  return bases.some((b) => {
    const bs = skel(b);
    if (bs[0] !== ns[0]) return false;
    return editDistance(bs, ns) <= 1 && editDistance(b, n) <= Math.max(2, Math.floor(n.length / 3));
  });
}

// --- Numbers the Indian way ---------------------------------------------------------------

/** 123456 -> "1,23,456". */
export const indianNumber = (n: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n));

/** 123456.5 -> "₹1,23,457"; large amounts also read well spoken: "₹12.5 lakh" is in `rupeesSpoken`. */
export const rupees = (n: number) => `₹${indianNumber(n)}`;

/** Spoken money: "₹4,50,000" reads as "4.5 lakh rupees"; 1.2 crore likewise. */
export function rupeesSpoken(n: number, lang: AssistantLang): string {
  const round1 = (x: number) => (Math.round(x * 10) / 10).toString();
  if (n >= 1_00_00_000) return lang === 'ta' ? `${round1(n / 1_00_00_000)} கோடி ரூபாய்` : `${round1(n / 1_00_00_000)} crore rupees`;
  if (n >= 1_00_000) return lang === 'ta' ? `${round1(n / 1_00_000)} லட்சம் ரூபாய்` : `${round1(n / 1_00_000)} lakh rupees`;
  return lang === 'ta' ? `${indianNumber(n)} ரூபாய்` : `${indianNumber(n)} rupees`;
}

/** 3725 seconds -> "1 hr 2 min" / "1 மணி 2 நிமிடம்"; under a minute "45 sec". */
export function duration(seconds: number, lang: AssistantLang): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (lang === 'ta') {
    if (h > 0) return `${h} மணி ${m} நிமிடம்`;
    if (m > 0) return `${m} நிமிடம்`;
    return `${s} வினாடி`;
  }
  if (h > 0) return `${h} hr ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} sec`;
}

// "1 லீட்கள் உள்ளன" -> "1 லீட் உள்ளது": the templates say a count + plural noun; for exactly one,
// Tamil wants the singular noun (and verb). Up to two words may sit between the number and the noun.
const TA_SINGULAR = /(^|[^\d,.])1 ((?:[^\s\d]+ ){0,2}?)(லீட்|கால்|ஃபாலோ-அப்)கள்( (?:வந்துள்ளன|உள்ளன|ஒப்படைக்கப்பட்டன))?/gu;
const TA_VERB_ONE: Record<string, string> = { ' வந்துள்ளன': ' வந்துள்ளது', ' உள்ளன': ' உள்ளது', ' ஒப்படைக்கப்பட்டன': ' ஒப்படைக்கப்பட்டது' };

export function tamilSingular(text: string): string {
  return text.replace(TA_SINGULAR, (_m, before: string, between: string, noun: string, verb?: string) => `${before}1 ${between}${noun}${verb ? TA_VERB_ONE[verb] : ''}`);
}
