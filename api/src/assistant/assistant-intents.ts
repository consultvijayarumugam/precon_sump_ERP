// Question -> intent, by fixed keyword and phrase sets in English, Tamil script and Tanglish.
// Rule-based and deterministic: no AI, nothing learned, and the question text never becomes
// SQL. The words left over after the keywords, dates and filler words are taken out are
// checked against the team's names (and, for a lead lookup, the leads' names). Pure: tested.
import { hasTamil, normalise, wordMatchesName, type AssistantLang } from './assistant-text.js';
import { parsePeriod, type ParsedPeriod } from './assistant-dates.js';

export const INTENTS = [
  'leads_created',
  'leads_by_status',
  'leads_by_construction',
  'followups_due',
  'followups_overdue',
  'calls',
  'handed_over',
  'sales_summary',
  'site_visits',
  'won',
  'not_called',
  'calls_not_updated',
  'top',
  'lead_lookup',
] as const;
export type Intent = (typeof INTENTS)[number];

export interface Person {
  id: string;
  fullName: string;
  role: { key: string };
}

export interface ParsedQuestion {
  /** The question as it was asked, minus "Hey Precon". */
  text: string;
  /** The language to answer in: Tamil when the question has Tamil script, else the chosen language. */
  lang: AssistantLang;
  intent: Intent | null;
  period: ParsedPeriod | null;
  /** calls: what was asked for. */
  metric?: 'calls' | 'connected' | 'talk';
  /** top: calls, wins, or both. */
  top?: ('calls' | 'won')[];
  /** leads_created: split by source or telecaller; handed_over / site_visits / sales_summary: by person. */
  breakdown?: 'source' | 'telecaller' | 'person';
  /** "my", "I", "நான்": about the asker. */
  self: boolean;
  /** "team", "total", "everyone", or a split by person: about other people. */
  team: boolean;
  /** Team members named in the question. */
  people: Person[];
  /** A name heard that fits more than one team member. */
  ambiguous?: { word: string; people: Person[] };
  /** lead_lookup: the last 10 digits of a phone number, or the words of a lead's name. */
  phone?: string;
  leadWords?: string[];
  /** lead_lookup without a lookup word: only answer if a lead is found (otherwise it's unknown). */
  lookupGuess?: boolean;
}

// --- Vocabulary ---------------------------------------------------------------------------
// An entry ending in "*" is a stem: the word may carry a Tamil ending ("கால்கள்", "லீட்களை").
// Everything else matches whole words; a space inside an entry is a multi-word phrase.

const LEAD = ['lead', 'leads', 'enquiry', 'enquiries', 'inquiry', 'inquiries', 'enquiri', 'லீட்*', 'லீடு*', 'லீட்ஸ்*', 'என்கொயரி*', 'விசாரணை*'];
const CREATED = ['new', 'created', 'came', 'come', 'got', 'get', 'received', 'incoming', 'added', 'arrived', 'vandhuchu', 'vanthuchu', 'vandhathu', 'vanthathu', 'vandhu', 'vanthu', 'vandha', 'vantha', 'vandhurukku', 'pudhu', 'puthu', 'pudhiya', 'puthiya', 'புது*', 'புதிய*', 'வந்த*', 'வந்து*', 'வந்துள்ள*', 'கிடைத்த*', 'உருவாக்க*'];
const SOURCE = ['source', 'sources', 'source wise', 'sourcewise', 'from where', 'where from', 'channel', 'channels', 'enga irundhu', 'engirundhu', 'engirunthu', 'சோர்ஸ்*', 'மூலம்*', 'எங்கிருந்து*', 'எங்கே இருந்து*'];
const TELECALLER_SPLIT = ['by telecaller', 'per telecaller', 'each telecaller', 'telecaller wise', 'telecallerwise', 'telecallers', 'telecaller', 'tele caller', 'tele callers', 'டெலிகாலர்*', 'டெலி காலர்*'];
const SALES_WORD = ['sales', 'salesperson', 'salespersons', 'salespeople', 'sales person', 'sales persons', 'sales team', 'sales people', 'salesman', 'salesmen', 'சேல்ஸ்*', 'சேல்ஸு*', 'விற்பனையாளர்*'];
const PERSON_SPLIT = ['by person', 'per person', 'each person', 'person wise', 'by salesperson', 'per salesperson', 'each salesperson', 'salesperson wise', 'everyone', 'each', 'wise', 'ovvoru', 'ovvorutharum', 'ஒவ்வொரு*', 'வாரியாக*', 'வாரியா*'];
const STATUS = ['status', 'statuses', 'stage', 'stages', 'pipeline', 'status wise', 'stage wise', 'nilai', 'nilamai', 'ஸ்டேட்டஸ்*', 'ஸ்டேடஸ்*', 'நிலை*', 'நிலவரம்*', 'ஸ்டேஜ்*', 'பைப்லைன்*'];
const CONSTRUCTION = ['construction', 'building', 'kattumanam', 'kattumana', 'kattidam', 'kattida', 'கட்டுமான*', 'கட்டிட*', 'கட்டட*', 'கன்ஸ்ட்ரக்ஷன்*', 'கன்ஸ்ட்ரக்சன்*'];
const FOLLOWUP = ['follow up', 'follow ups', 'followup', 'followups', 'folloup', 'follow', 'callback', 'callbacks', 'call back', 'call backs', 'reminder', 'reminders', 'ஃபாலோ*', 'பாலோ*', 'ஃபாலோஅப்*', 'கால்பேக்*', 'கால் பேக்*', 'திரும்ப அழை*', 'மீண்டும் அழை*', 'நினைவூட்ட*'];
const OVERDUE = ['overdue', 'over due', 'pending', 'missed', 'late', 'delayed', 'not done', 'backlog', 'old', 'ஓவர்டியூ*', 'ஓவர் டியூ*', 'பெண்டிங்*', 'நிலுவை*', 'தாமத*', 'தவறிய*', 'தவறவிட்ட*', 'மிஸ்*', 'விடுபட்ட*', 'தள்ளிப்போன*', 'செய்யாத*', 'பண்ணாத*', 'mudiyatha', 'pannatha', 'pannala', 'seiyala', 'seiyatha'];
const CALL = ['call', 'calls', 'calling', 'called', 'dial', 'dials', 'dialled', 'dialed', 'phone call', 'phone calls', 'கால்*', 'அழைப்ப*', 'அழைத்த*', 'கூப்பிட்ட*', 'போன் கால்*'];
const CONNECTED = ['connected', 'connect', 'connects', 'answered', 'picked', 'picked up', 'attended', 'reached', 'connect aana', 'connect aachu', 'edutha', 'eduthanga', 'eduthaanga', 'கனெக்ட்*', 'இணைந்த*', 'எடுத்த*', 'பதிலளித்த*'];
const TALK = ['talk time', 'talktime', 'talk', 'talking time', 'time spent', 'duration', 'minutes', 'pesina neram', 'pesuna neram', 'pesiya neram', 'pesunathu', 'டாக் டைம்*', 'டாக்டைம்*', 'டாக்*', 'பேசிய நேர*', 'பேசின நேர*', 'பேச்சு நேர*', 'பேசிய*'];
const HANDED = ['handed', 'handed over', 'hand over', 'handover', 'handovers', 'hand overs', 'passed', 'transferred', 'qualified', 'qualify', 'sent to sales', 'gave to sales', 'given to sales', 'ஹேண்ட் ஓவர்*', 'ஹேண்ட்ஓவர்*', 'ஹேண்டோவர்*', 'ஒப்படை*', 'குவாலிஃபை*', 'குவாலிபை*', 'சேல்ஸுக்கு*', 'சேல்ஸ்க்கு*', 'salesku', 'sales ku'];
const SUMMARY = ['summary', 'summery', 'report', 'performance', 'how is', 'how are', 'doing', 'overview', 'scorecard', 'சுருக்க*', 'ரிப்போர்ட்*', 'செயல்திறன்*', 'நிலவரம்*', 'பெர்ஃபார்மன்ஸ்*'];
const SITE_VISIT = ['site visit', 'site visits', 'sitevisit', 'sitevisits', 'visit', 'visits', 'visited', 'field visit', 'field visits', 'site ku', 'siteku', 'சைட் விசிட்*', 'சைட்விசிட்*', 'விசிட்*', 'தள வருகை*', 'தளத்துக்கு*', 'தளத்திற்கு*', 'சைட்டுக்கு*', 'சைட்க்கு*'];
const WON = ['won', 'win', 'wins', 'winning', 'closed', 'converted', 'conversion', 'conversions', 'deal', 'deals', 'booked', 'booking', 'bookings', 'order', 'orders', 'jeyichathu', 'jeichathu', 'jeyicha', 'jeicha', 'close aana', 'close aachu', 'வென்ற*', 'வென்றோ*', 'வின்*', 'க்ளோஸ்*', 'கன்வர்ட்*', 'டீல்*', 'ஆர்டர்*', 'புக்கிங்*', 'ஜெயித்த*', 'ஜெயிச்ச*'];
const REVENUE = ['revenue', 'amount', 'value', 'business', 'turnover', 'money', 'income', 'sales value', 'ரெவின்யூ*', 'ரெவென்யூ*', 'வருவாய்*', 'வருமான*', 'தொகை*', 'பணம்*', 'டர்ன்ஓவர்*', 'வியாபார*'];
const NOT_CALLED = ['not called', 'not yet called', 'not been called', 'never called', 'uncalled', 'yet to call', 'yet to be called', 'havent called', 'have not called', 'didnt call', 'did not call', 'no call', 'no calls', 'not contacted', 'untouched', 'call pannala', 'call pannatha', 'call pannaatha', 'call seiyatha', 'call seyyatha', 'call panna vendiya', 'கால் பண்ணாத*', 'கால் செய்யாத*', 'கால் பண்ணல*', 'கால் செய்யப்படாத*', 'அழைக்காத*', 'அழைக்கப்படாத*', 'கூப்பிடாத*', 'தொடர்பு கொள்ளாத*'];
const NOT_UPDATED = ['not updated', 'no update', 'not logged', 'no outcome', 'without outcome', 'outcome missing', 'update pannala', 'update pannatha', 'update seiyala', 'update seiyatha', 'அப்டேட் பண்ணாத*', 'அப்டேட் செய்யாத*', 'அப்டேட் இல்லாத*', 'அப்டேட் பண்ணல*', 'அப்டேட் செய்யப்படாத*', 'புதுப்பிக்காத*', 'புதுப்பிக்கப்படாத*'];
const TOP = ['top', 'best', 'highest', 'most', 'leading', 'number one', 'no 1', 'first place', 'topper', 'leader', 'champion', 'performer', 'top performer', 'best performer', 'டாப்*', 'முதலிட*', 'அதிக*', 'சிறந்த*', 'முன்னணி*', 'நம்பர் ஒன்*'];
const LOOKUP = ['details', 'detail', 'about', 'find', 'search', 'lookup', 'look up', 'info', 'information', 'status of', 'details of', 'tell me about', 'customer', 'number', 'phone', 'mobile', 'pathi', 'patthi', 'vivaram', 'பற்றி*', 'விவர*', 'டீடெயில்*', 'தேடு*', 'கஸ்டமர்*', 'வாடிக்கையாளர்*', 'நம்பர்*', 'எண்*'];
const SELF = ['my', 'me', 'i', 'mine', 'myself', 'en', 'enoda', 'ennoda', 'ennudaiya', 'naan', 'naa', 'enaku', 'enakku', 'என்', 'எனது', 'எனக்கு', 'என்னுடைய', 'என்னோட', 'என்னோடு', 'நான்', 'நான்தான்'];
const TEAM = ['team', 'teams', 'everyone', 'everybody', 'company', 'whole team', 'all of us', 'ellarum', 'ellaarum', 'ellorum', 'டீம்*', 'எல்லாரு*', 'எல்லோரு*', 'அனைவர*', 'நிறுவன*'];

/** Filler words: never a name. */
const FILLER = [
  'how', 'many', 'much', 'what', 'whats', 'which', 'who', 'whom', 'whose', 'is', 'are', 'was', 'were', 'be', 'been', 'the', 'a', 'an', 'of', 'for', 'in', 'on', 'at', 'to', 'by', 'with', 'from',
  'did', 'does', 'do', 'done', 'has', 'have', 'had', 'tell', 'show', 'give', 'please', 'pls', 'plz', 'can', 'could', 'you', 'u', 'count', 'list', 'number', 'numbers', 'any', 'there', 'so', 'far',
  'and', 'or', 'it', 'this', 'that', 'these', 'those', 'up', 'out', 'make', 'made', 'making', 'get', 'got', 'let', 'know', 'see', 'check', 'today', 'still', 'yet', 'now', 'still', 'me', 'us',
  'we', 'our', 'they', 'their', 'he', 'she', 'his', 'her', 'them', 'him', 'okay', 'ok', 'hi', 'hey', 'hello', 'precon', 'sir', 'madam', 'mam', 'please', 'thanks', 'thank', 'all', 'some', 'my',
  'ethana', 'ethanai', 'evlo', 'evvalavu', 'yethana', 'enna', 'yenna', 'sollu', 'sollunga', 'sol', 'kaatu', 'kaattu', 'iruku', 'irukku', 'irukka', 'irukkaa', 'irundhuchu', 'panna', 'pannen',
  'panninen', 'panniten', 'pannirukken', 'pannanga', 'pannirukaanga', 'aachu', 'aagudhu', 'kudu', 'kudunga', 'venum', 'vendum', 'paaru', 'paarunga', 'la', 'le', 'ku', 'oda', 'ode', 'da', 'di',
  'pa', 'ma', 'anna', 'akka', 'ka', 'ah', 'ya', 'yaaru', 'yaar', 'yar', 'evanga', 'ellam', 'ellaam', 'than', 'thaan', 'dhaan', 'ivlo', 'innum', 'ippo', 'ipo', 'eppo',
  'total', 'overall', 'altogether', 'motham', 'mottham', 'moththam', 'whole',
];
const FILLER_TA = ['எத்தனை*', 'என்ன*', 'எவ்வளவு*', 'சொல்*', 'காட்டு*', 'உள்ள*', 'இருக்*', 'இருந்த*', 'செய்*', 'பண்ண*', 'ஆன*', 'ஆகி*', 'ஆச்சு*', 'கொடு*', 'வேண்டும்*', 'பார்*', 'தெரி*', 'யார்*', 'யாரு*', 'ஒரு', 'அந்த', 'இந்த', 'அது', 'இது', 'மற்றும்', 'எப்போ*', 'எப்ப*', 'இப்போ*', 'இப்ப*', 'இன்னும்*', 'தான்', 'மொத்த*', 'எல்லா*', 'அனைத்து*', 'ஹே', 'ப்ரீகான்*', 'பிரீகான்*', 'நீங்கள்*', 'உங்க*', 'நாம்*', 'நாங்க*', 'எங்க*', 'எந்த*', 'எது*', 'அவர்*'];

const L = '[\\p{L}\\p{M}]';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

function compile(list: string[]): RegExp {
  const parts = list.map((w) => (w.endsWith('*') ? `${esc(w.slice(0, -1))}${L}*` : `${esc(w)}(?!${L})`));
  return new RegExp(`(?<!${L})(?:${parts.join('|')})`, 'gu');
}

const RE = {
  LEAD: compile(LEAD), CREATED: compile(CREATED), SOURCE: compile(SOURCE), TELECALLER_SPLIT: compile(TELECALLER_SPLIT), SALES_WORD: compile(SALES_WORD),
  PERSON_SPLIT: compile(PERSON_SPLIT), STATUS: compile(STATUS), CONSTRUCTION: compile(CONSTRUCTION), FOLLOWUP: compile(FOLLOWUP), OVERDUE: compile(OVERDUE),
  CALL: compile(CALL), CONNECTED: compile(CONNECTED), TALK: compile(TALK), HANDED: compile(HANDED), SUMMARY: compile(SUMMARY), SITE_VISIT: compile(SITE_VISIT),
  WON: compile(WON), REVENUE: compile(REVENUE), NOT_CALLED: compile(NOT_CALLED), NOT_UPDATED: compile(NOT_UPDATED), TOP: compile(TOP), LOOKUP: compile(LOOKUP),
  SELF: compile(SELF), TEAM: compile(TEAM), FILLER: compile([...FILLER, ...FILLER_TA]),
};
type Vocab = keyof typeof RE;
const VOCAB_KEYS = Object.keys(RE) as Vocab[];

const has = (text: string, key: Vocab) => {
  RE[key].lastIndex = 0;
  return RE[key].test(text);
};

/** The words not covered by any vocabulary, date or filler: candidate names. */
function leftoverWords(text: string): string[] {
  let rest = ` ${text} `;
  for (const key of VOCAB_KEYS) rest = rest.replace(RE[key], ' ');
  return rest
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w));
}

/**
 * Team members named in the question. A word matches a person when it sounds like their
 * first name (any spelling, English or Tamil script, with endings like "'s" or "-ஓட").
 * Two words matching one person's first and last name pick that person.
 */
export function matchPeople(words: string[], people: Person[]): { people: Person[]; used: Set<number>; ambiguous?: { word: string; people: Person[] } } {
  const used = new Set<number>();
  const found: Person[] = [];
  let ambiguous: { word: string; people: Person[] } | undefined;
  for (let i = 0; i < words.length; i++) {
    if (used.has(i)) continue;
    // First names only: a surname on its own ("Kumar") is too common to mean one person.
    const hits = people.filter((p) => wordMatchesName(words[i], p.fullName.split(/\s+/)[0]));
    if (hits.length === 0) continue;
    let pick = hits;
    if (hits.length > 1 && i + 1 < words.length) {
      // "Kavya R" / "Kavya Ramesh": the next word may narrow it down.
      const narrowed = hits.filter((p) => p.fullName.split(/\s+/).slice(1).some((part) => wordMatchesName(words[i + 1], part) || part.toLowerCase().startsWith(words[i + 1])));
      if (narrowed.length >= 1) {
        pick = narrowed;
        used.add(i + 1);
      }
    }
    if (pick.length > 1) {
      // The same first name twice: an exact full-name word wins, else it's ambiguous.
      ambiguous = ambiguous ?? { word: words[i], people: pick };
      used.add(i);
      continue;
    }
    used.add(i);
    if (!found.some((f) => f.id === pick[0].id)) found.push(pick[0]);
  }
  return { people: found, used, ambiguous: found.length ? undefined : ambiguous };
}

/** Read a question: what it asks, for which period, about whom. Never touches the database. */
export function parseQuestion(raw: string, chosenLang: AssistantLang, team: Person[], now: Date = new Date()): ParsedQuestion {
  const text = normalise(raw);
  const lang: AssistantLang = hasTamil(raw) ? 'ta' : chosenLang;

  // A phone number (spoken numbers often come with spaces: "98765 43210").
  const joined = text.replace(/(\d)[\s-]+(?=\d)/g, '$1');
  const phoneMatch = /\d{6,}/.exec(joined);

  const { period, rest } = parsePeriod(phoneMatch ? joined.replace(phoneMatch[0], ' ') : text, now);
  const base: ParsedQuestion = {
    text: raw.trim(),
    lang,
    intent: null,
    period,
    self: has(rest, 'SELF'),
    team: has(rest, 'TEAM'),
    people: [],
  };

  if (phoneMatch) return { ...base, intent: 'lead_lookup', phone: phoneMatch[0].slice(-10) };

  const words = leftoverWords(rest);
  const matched = matchPeople(words, team);
  const nameWords = words.filter((_, i) => !matched.used.has(i));
  const q: ParsedQuestion = { ...base, people: matched.people, ambiguous: matched.ambiguous };
  const lookupCue = has(rest, 'LOOKUP');
  const splitByPerson = has(rest, 'PERSON_SPLIT') || has(rest, 'TELECALLER_SPLIT') || (has(rest, 'SALES_WORD') && !matched.people.length);
  const lookup = (guess: boolean): ParsedQuestion => ({ ...q, intent: 'lead_lookup', people: [], ambiguous: undefined, leadWords: words, lookupGuess: guess });

  if (has(rest, 'NOT_CALLED')) return { ...q, intent: 'not_called', team: q.team || splitByPerson };
  if (has(rest, 'NOT_UPDATED')) return { ...q, intent: 'calls_not_updated', team: q.team || splitByPerson };
  if (has(rest, 'TOP')) {
    const calls = has(rest, 'CALL') || has(rest, 'TALK');
    const won = has(rest, 'WON') || has(rest, 'REVENUE');
    return { ...q, intent: 'top', team: true, top: calls && !won ? ['calls'] : won && !calls ? ['won'] : ['calls', 'won'] };
  }
  if (has(rest, 'FOLLOWUP')) return { ...q, intent: has(rest, 'OVERDUE') ? 'followups_overdue' : 'followups_due', team: q.team || splitByPerson };
  if (has(rest, 'SITE_VISIT')) return { ...q, intent: 'site_visits', breakdown: splitByPerson || q.team ? 'person' : undefined, team: q.team || splitByPerson };
  if (has(rest, 'HANDED')) return { ...q, intent: 'handed_over', breakdown: splitByPerson || q.team ? 'person' : undefined, team: q.team || splitByPerson };
  if (has(rest, 'SUMMARY') && (has(rest, 'SALES_WORD') || matched.people.length > 0)) {
    return { ...q, intent: 'sales_summary', breakdown: matched.people.length ? undefined : 'person', team: q.team || !matched.people.length };
  }
  if (has(rest, 'WON') || has(rest, 'REVENUE')) return { ...q, intent: 'won', team: q.team || splitByPerson };
  if (has(rest, 'CALL') || has(rest, 'TALK') || has(rest, 'CONNECTED')) {
    const metric = has(rest, 'TALK') ? 'talk' : has(rest, 'CONNECTED') ? 'connected' : 'calls';
    return { ...q, intent: 'calls', metric, team: q.team || splitByPerson };
  }
  if (has(rest, 'CONSTRUCTION')) return { ...q, intent: 'leads_by_construction', team: q.team || splitByPerson };
  if (has(rest, 'STATUS')) {
    // "status of Ramesh": a lead. "Kavya's status" / "leads by status": counts.
    if (words.length && (lookupCue || !matched.people.length) && nameWords.length) return lookup(false);
    return { ...q, intent: 'leads_by_status', team: q.team || splitByPerson };
  }
  if (has(rest, 'LEAD')) {
    if (lookupCue && nameWords.length) return lookup(false);
    if (nameWords.length && !matched.people.length && !has(rest, 'CREATED') && !q.self && !q.team) return lookup(true);
    const breakdown = has(rest, 'SOURCE') ? 'source' : has(rest, 'TELECALLER_SPLIT') || has(rest, 'PERSON_SPLIT') ? 'telecaller' : undefined;
    return { ...q, intent: 'leads_created', breakdown, team: q.team || breakdown === 'telecaller' };
  }
  if (has(rest, 'CREATED') && has(rest, 'SOURCE')) return { ...q, intent: 'leads_created', breakdown: 'source' };
  if (lookupCue && words.length) return lookup(false);
  // Just a name ("Ramesh Kumar"): try it as a lead; if no lead has that name it's an unknown question.
  if (words.length > 0 && words.length <= 3 && !matched.people.length) return lookup(true);
  return q;
}
