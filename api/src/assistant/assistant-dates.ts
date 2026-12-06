// Date words in a question -> a range of India days. English, Tamil script and Tanglish.
// Pure (takes `now`), so it's unit tested; "today" is the India date, not the server's.
import { businessDate } from '../workflow/business-periods.js';

export interface DayRange {
  /** First day, YYYY-MM-DD (India), inclusive. */
  from: string;
  /** Last day, YYYY-MM-DD (India), inclusive. */
  to: string;
}

export type PeriodKind =
  | 'today' | 'yesterday' | 'day_before' | 'tomorrow' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'last_days' | 'day' | 'range';

export interface ParsedPeriod extends DayRange {
  kind: PeriodKind;
  /** "today", "on 5 Dec", "from 1 Dec to 5 Dec" (to slot into a sentence). */
  label: { en: string; ta: string };
}

const DAY = 86_400_000;
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (ymd: string) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0 ... Sun = 6

const MONTH_NAMES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_TA = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'];
// What speech recognition and people actually write for each month (English words, Tamil script).
const MONTH_WORDS: string[][] = [
  ['january', 'jan', 'ஜனவரி'],
  ['february', 'feb', 'பிப்ரவரி', 'பெப்ரவரி'],
  ['march', 'mar', 'மார்ச்', 'மார்ச்சு'],
  ['april', 'apr', 'ஏப்ரல்'],
  ['may', 'மே'],
  ['june', 'jun', 'ஜூன்'],
  ['july', 'jul', 'ஜூலை'],
  ['august', 'aug', 'ஆகஸ்ட்', 'ஆகஸ்டு'],
  ['september', 'sep', 'sept', 'செப்டம்பர்', 'செப்டெம்பர்'],
  ['october', 'oct', 'அக்டோபர்'],
  ['november', 'nov', 'நவம்பர்'],
  ['december', 'dec', 'டிசம்பர்', 'டிசெம்பர்'],
];

const dayLabel = (ymd: string) => {
  const [, m, d] = ymd.split('-').map(Number);
  return { en: `${d} ${MONTH_NAMES_EN[m - 1]}`, ta: `${d} ${MONTHS_TA[m - 1]}` };
};

// A word that may carry a Tamil case ending ("இன்றைக்கு", "நேற்றைய"): match the stem and any letters after it.
const L = '[\\p{L}\\p{M}]';
const START = `(?<!${L})`;
const END = `(?!${L})`;
const words = (list: string[]) => list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|');
/** Whole words (English and Tanglish). */
const whole = (list: string[]) => new RegExp(`${START}(?:${words(list)})${END}`, 'u');
/** Tamil stems: the word may continue with an ending. */
const stem = (list: string[]) => new RegExp(`${START}(?:${words(list)})${L}*`, 'u');

interface Rule {
  kind: PeriodKind;
  res: RegExp[];
}

// Order matters: longer phrases first ("day before yesterday" before "yesterday").
const RULES: Rule[] = [
  { kind: 'day_before', res: [whole(['day before yesterday', 'munthanaal', 'munthanal', 'mundhanaal', 'mundanal']), stem(['முந்தாநாள்', 'முந்தா நாள்', 'முந்தைய நாள்'])] },
  { kind: 'yesterday', res: [whole(['yesterday', 'yesterdays', 'nethu', 'netru', 'nethiku', 'nethaiku', 'nethikku', 'nethaikku', 'nethaiya', 'neththu', 'nethiki', 'nethikki', 'nethaikki', 'netraiku']), stem(['நேற்று', 'நேற்றை', 'நேத்து', 'நேத்தை', 'நேத்திக்', 'நேத்தைக்', 'நேற்றைக்'])] },
  { kind: 'tomorrow', res: [whole(['tomorrow', 'tommorow', 'tmrw', 'naalaiku', 'nalaiku', 'naalaikku', 'naalai', 'nalai']), stem(['நாளை', 'நாளைக்கு'])] },
  { kind: 'today', res: [whole(['today', 'todays', 'tday', 'innaiku', 'inniki', 'innikku', 'innaikku', 'indru', 'inaiki', 'iniki', 'innaiki', 'innaikki', 'innikki', 'ennaiku', 'innaki', 'inaikku', 'innaku', 'indraiku', 'now', 'so far today']), stem(['இன்று', 'இன்றை', 'இன்னைக்', 'இன்னிக்', 'இன்னக்', 'இண்ணைக்', 'இன்னைக', 'இண்ணிக்'])] },
  { kind: 'last_week', res: [whole(['last week', 'previous week', 'past week', 'pona vaaram', 'pona varam', 'pona vaaram', 'kadandha vaaram', 'kadantha vaaram', 'pona week', 'last vaaram']), stem(['போன வாரம', 'கடந்த வாரம', 'முந்தைய வாரம', 'சென்ற வாரம'])] },
  { kind: 'this_week', res: [whole(['this week', 'week so far', 'intha vaaram', 'indha vaaram', 'inda varam', 'intha varam', 'indha varam', 'this weeks', 'intha week', 'indha week', 'this vaaram']), stem(['இந்த வாரம', 'இந்த வார'])] },
  { kind: 'last_month', res: [whole(['last month', 'previous month', 'past month', 'pona maasam', 'pona masam', 'poana maasam', 'kadandha maasam', 'kadantha maadham', 'pona month', 'last maasam']), stem(['போன மாதம', 'போன மாச', 'கடந்த மாதம', 'சென்ற மாதம', 'முந்தைய மாதம'])] },
  { kind: 'this_month', res: [whole(['this month', 'month so far', 'intha maasam', 'indha maasam', 'intha masam', 'indha masam', 'this months', 'intha madham', 'intha month', 'indha month', 'this maasam', 'intha maasam']), stem(['இந்த மாதம', 'இந்த மாச', 'இம்மாதம'])] },
];

const WEEKDAYS: string[][] = [
  ['monday', 'mon', 'thingal', 'thingatkizhamai', 'திங்கள்', 'திங்கட்கிழமை'],
  ['tuesday', 'tue', 'tues', 'sevvai', 'செவ்வாய்'],
  ['wednesday', 'wed', 'budhan', 'puthan', 'bhudhan', 'புதன்'],
  ['thursday', 'thu', 'thur', 'thurs', 'viyazhan', 'vyazhan', 'வியாழன்', 'வியாழக்கிழமை'],
  ['friday', 'fri', 'velli', 'வெள்ளி', 'வெள்ளிக்கிழமை'],
  ['saturday', 'sat', 'sani', 'சனி', 'சனிக்கிழமை'],
  ['sunday', 'sun', 'gnayiru', 'nyayiru', 'ஞாயிறு', 'ஞாயிற்றுக்கிழமை'],
];

/** A day-of-month with an optional English ordinal or Tamil "ஆம் தேதி" / "ம் தேதி". */
const DAY_NUM = '(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*(?:ஆம்|ம்|வது))?(?:\\s*(?:தேதி|தேதியன்று|date|thethi|thedhi))?';

function monthIndex(word: string): number {
  const w = word.toLowerCase();
  return MONTH_WORDS.findIndex((list) => list.some((m) => w === m || (m.length > 3 && w.startsWith(m))));
}

const monthAlternatives = () => MONTH_WORDS.flat().sort((a, b) => b.length - a.length).map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/** Build YYYY-MM-DD, choosing last year when the date (without a year) would be in the future. */
function ymdOf(day: number, month0: number, year: number | null, today: string): string | null {
  if (month0 < 0 || month0 > 11 || day < 1 || day > 31) return null;
  const y = year ?? Number(today.slice(0, 4));
  const d = new Date(Date.UTC(y, month0, day));
  if (d.getUTCMonth() !== month0) return null; // 31 Feb
  let ymd = d.toISOString().slice(0, 10);
  if (year === null && ymd > today) ymd = new Date(Date.UTC(y - 1, month0, day)).toISOString().slice(0, 10);
  return ymd;
}

interface DateHit {
  ymd: string;
  index: number;
  text: string;
}

/** Every specific date in the text: "5 December", "Dec 5th", "5/12", "2026-12-05", "டிசம்பர் 5", "5ஆம் தேதி". */
function specificDates(text: string, today: string): DateHit[] {
  const hits: DateHit[] = [];
  const months = monthAlternatives();
  const year = '(?:\\s+(20\\d\\d))?';
  const patterns: { re: RegExp; read: (m: RegExpExecArray) => string | null }[] = [
    { re: /(?<!\d)(20\d\d)-(\d{1,2})-(\d{1,2})(?!\d)/gu, read: (m) => ymdOf(Number(m[3]), Number(m[2]) - 1, Number(m[1]), today) },
    {
      re: /(?<!\d)(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?(?!\d)/gu,
      read: (m) => ymdOf(Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : null, today),
    },
    { re: new RegExp(`(?<!\\d)${DAY_NUM}\\s*(?:of\\s+)?(${months})${L}*${year}`, 'gu'), read: (m) => ymdOf(Number(m[1]), monthIndex(m[2]), m[3] ? Number(m[3]) : null, today) },
    { re: new RegExp(`${START}(${months})${L}*\\s*${DAY_NUM}${year}`, 'gu'), read: (m) => ymdOf(Number(m[2]), monthIndex(m[1]), m[3] ? Number(m[3]) : null, today) },
    // "on the 5th", "5ஆம் தேதி": a day of this month (or last month if it hasn't come yet).
    {
      re: /(?<!\d)(\d{1,2})(?:st|nd|rd|th|\s*(?:ஆம்|ம்)\s*(?:தேதி\S*)|\s*(?:தேதி\S*|thethi|thedhi))(?!\p{L})/gu,
      read: (m) => {
        const d = Number(m[1]);
        let ymd = ymdOf(d, Number(today.slice(5, 7)) - 1, Number(today.slice(0, 4)), today);
        if (ymd && ymd > today) {
          const prev = addDays(`${today.slice(0, 7)}-01`, -1);
          ymd = ymdOf(d, Number(prev.slice(5, 7)) - 1, Number(prev.slice(0, 4)), today);
        }
        return ymd;
      },
    },
  ];
  let rest = text;
  for (const p of patterns) {
    for (const m of rest.matchAll(p.re)) {
      const ymd = p.read(m);
      if (ymd) hits.push({ ymd, index: m.index ?? 0, text: m[0] });
    }
    // Blank out what matched so a later, looser pattern doesn't read it again.
    rest = rest.replace(p.re, (s) => ' '.repeat(s.length));
  }
  return hits.sort((a, b) => a.index - b.index);
}

function periodOf(kind: PeriodKind, today: string, extra?: { from: string; to: string; days?: number }): ParsedPeriod {
  const mon = addDays(today, -weekday(today));
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (kind) {
    case 'today':
      return { kind, from: today, to: today, label: { en: 'today', ta: 'இன்று' } };
    case 'yesterday': {
      const d = addDays(today, -1);
      return { kind, from: d, to: d, label: { en: 'yesterday', ta: 'நேற்று' } };
    }
    case 'day_before': {
      const d = addDays(today, -2);
      return { kind, from: d, to: d, label: { en: `on ${dayLabel(d).en}`, ta: `${dayLabel(d).ta} அன்று` } };
    }
    case 'tomorrow': {
      const d = addDays(today, 1);
      return { kind, from: d, to: d, label: { en: 'tomorrow', ta: 'நாளை' } };
    }
    case 'this_week':
      return { kind, from: mon, to: today, label: { en: 'this week', ta: 'இந்த வாரம்' } };
    case 'last_week':
      return { kind, from: addDays(mon, -7), to: addDays(mon, -1), label: { en: 'last week', ta: 'கடந்த வாரம்' } };
    case 'this_month':
      return { kind, from: monthStart, to: today, label: { en: 'this month', ta: 'இந்த மாதம்' } };
    case 'last_month': {
      const lastDay = addDays(monthStart, -1);
      return { kind, from: `${lastDay.slice(0, 7)}-01`, to: lastDay, label: { en: 'last month', ta: 'கடந்த மாதம்' } };
    }
    case 'last_days':
      return {
        kind,
        from: extra!.from,
        to: extra!.to,
        label: { en: `in the last ${extra!.days} days`, ta: `கடந்த ${extra!.days} நாட்களில்` },
      };
    case 'day': {
      const l = dayLabel(extra!.from);
      return { kind, from: extra!.from, to: extra!.from, label: { en: `on ${l.en}`, ta: `${l.ta} அன்று` } };
    }
    case 'range': {
      const a = dayLabel(extra!.from);
      const b = dayLabel(extra!.to);
      return { kind, from: extra!.from, to: extra!.to, label: { en: `from ${a.en} to ${b.en}`, ta: `${a.ta} முதல் ${b.ta} வரை` } };
    }
  }
}

/** Ranges in a sentence ("between", "on") read better with "on"/"from" already in the label. */
export interface DateParse {
  period: ParsedPeriod | null;
  /** The question with the date words taken out (so they aren't mistaken for a name). */
  rest: string;
}

/**
 * Find the period a (normalised) question asks about. Null when it names none; the caller
 * then uses the intent's usual period (today for activity, this month for wins).
 */
export function parsePeriod(text: string, now: Date = new Date()): DateParse {
  const today = businessDate(now);
  const remove = (s: string, re: RegExp) => s.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`), ' ').replace(/\s+/g, ' ').trim();

  // "last 7 days", "past 10 days", "கடந்த 7 நாட்களில்", "last 7 naal"
  const lastDays = /(?:last|past|previous|கடந்த|போன|pona|kadandha)\s+(\d{1,3})\s*(?:days?|naal\S*|நாள்\S*|நாட்\S*)/u.exec(text);
  if (lastDays) {
    const n = Math.min(Number(lastDays[1]), 400);
    if (n >= 1) return { period: periodOf('last_days', today, { from: addDays(today, -(n - 1)), to: today, days: n }), rest: remove(text, new RegExp(lastDays[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u')) };
  }

  const dates = specificDates(text, today);
  if (dates.length >= 2) {
    const sorted = [dates[0].ymd, dates[1].ymd].sort();
    let rest = text;
    for (const d of dates) rest = rest.replace(d.text, ' ');
    rest = rest.replace(/(?<![\p{L}\p{M}])(from|between|to|till|until|and|முதல்|வரை|லிருந்து|இருந்து)(?![\p{L}\p{M}])/gu, ' ');
    return { period: periodOf('range', today, { from: sorted[0], to: sorted[1] }), rest: rest.replace(/\s+/g, ' ').trim() };
  }
  if (dates.length === 1) {
    const rest = text.replace(dates[0].text, ' ').replace(/(?<![\p{L}\p{M}])(on|அன்று)(?![\p{L}\p{M}])/gu, ' ');
    return { period: periodOf('day', today, { from: dates[0].ymd, to: dates[0].ymd }), rest: rest.replace(/\s+/g, ' ').trim() };
  }

  for (const rule of RULES) {
    for (const re of rule.res) {
      if (re.test(text)) return { period: periodOf(rule.kind, today), rest: remove(text, re) };
    }
  }

  // A weekday: the latest one up to today ("on Monday", "last Monday", "திங்கள் அன்று").
  for (let i = 0; i < WEEKDAYS.length; i++) {
    const tamil = WEEKDAYS[i].filter((w) => /[\u0B80-\u0BFF]/.test(w));
    const latin = WEEKDAYS[i].filter((w) => !/[\u0B80-\u0BFF]/.test(w) && w.length > 3);
    const re = latin.length ? new RegExp(`${START}(?:last\\s+|on\\s+|pona\\s+)?(?:${words(latin)})${END}|${START}(?:${words(tamil)})${L}*`, 'u') : stem(tamil);
    if (re.test(text)) {
      const back = (weekday(today) - i + 7) % 7;
      const d = addDays(today, -back);
      return { period: periodOf('day', today, { from: d, to: d }), rest: remove(text, re) };
    }
  }
  return { period: null, rest: text };
}

/** A period from its kind alone (an intent's usual period). */
export const defaultPeriod = (kind: 'today' | 'this_month', now: Date = new Date()) => periodOf(kind, businessDate(now));
