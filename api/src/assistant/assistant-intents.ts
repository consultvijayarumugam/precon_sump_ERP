// Question -> what is asked. Rule-based and deterministic: no AI, nothing learned at run time,
// and the question text never becomes SQL. Steps:
//   1. normalise: "Hey Precon" off, a phone number, the date words (India time);
//   2. every word becomes a canonical token (assistant-lexicon: spoken Tamil, Tamil-script
//      English, Tanglish and English all map to one word), fillers dropped, word order ignored;
//   3. the parts are picked out: subjects (leads, calls, visits...), the measure (count, list,
//      top), filters matched against the live status / construction-stage / city names, the
//      lead source, product and sump size, and team members' names (fuzzy, any script);
//   4. every possible meaning is scored; a clear winner is answered, close ones are offered as
//      "Did you mean" choices, and only when nothing is close is the question refused.
// Pure (the live names come in as `Vocabulary`), so every phrasing is unit tested.
import { parsePeriod, type ParsedPeriod } from './assistant-dates.js';
import { applyPhrases, canonOf, cityAliasOf, isFiller, SUBJECT_TOKENS, SUMP_SIZES } from './assistant-lexicon.js';
import { editDistance, hasTamil, normalise, soundKey, wordMatchesName, type AssistantLang } from './assistant-text.js';

export const INTENTS = [
  'leads_created',
  'leads',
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

export interface NamedRef {
  id: string;
  name: string;
}
export interface StageRef extends NamedRef {
  /** The lead status the stage belongs to (WON / LOST stages count by closing date). */
  phase: string;
}

/** The live names the engine matches against (users, statuses, construction stages, cities). */
export interface Vocabulary {
  team: Person[];
  stages: StageRef[];
  construction: NamedRef[];
  cities: string[];
}

export const LEAD_SOURCES = ['META', 'WHATSAPP', 'WEBSITE', 'REFERRAL', 'MANUAL', 'API'] as const;
export type SourceKey = (typeof LEAD_SOURCES)[number] | 'OTHER';

/** Lead filters picked out of the question. All fixed values or ids of live records. */
export interface LeadFilters {
  stages: StageRef[];
  construction: NamedRef[];
  sources: SourceKey[];
  product?: 'SUMP' | 'MICROBES';
  sizes: number[];
  cities: string[];
}

export type Decision = 'answer' | 'choices' | 'unknown' | 'greeting' | 'thanks' | 'help' | 'bye';

/** One possible meaning, with how well the question fits it. */
export interface Candidate {
  intent: Intent;
  score: number;
  metric?: 'calls' | 'connected' | 'talk';
  top?: ('calls' | 'won')[];
  breakdown?: 'source' | 'telecaller' | 'person' | 'status' | 'construction';
  /** A lead lookup on leftover words only: answer it only if such a lead exists. */
  guess?: boolean;
}

export interface ParsedQuestion {
  /** The question as it was asked, minus "Hey Precon". */
  text: string;
  /** The language to answer in: Tamil when the question has Tamil script, else the chosen language. */
  lang: AssistantLang;
  decision: Decision;
  /** The best meaning (also set when the decision is "choices": the first choice). */
  intent: Intent | null;
  /** Every meaning that fits, best first. */
  candidates: Candidate[];
  period: ParsedPeriod | null;
  metric?: 'calls' | 'connected' | 'talk';
  top?: ('calls' | 'won')[];
  breakdown?: Candidate['breakdown'];
  /** "list", "show", "which", "யார்": the answer lists the rows (and speaks the first three). */
  list: boolean;
  /** "my", "I", "நான்": about the asker. */
  self: boolean;
  /** "team", "everyone", or a split by person: about other people. */
  team: boolean;
  people: Person[];
  /** A name heard that fits more than one team member. */
  ambiguous?: { word: string; people: Person[] };
  filters: LeadFilters;
  /** lead_lookup: the last 10 digits of a phone number, or the words of a lead's name. */
  phone?: string;
  leadWords?: string[];
  lookupGuess?: boolean;
  /** The canonical tokens heard (for the admin review page and tests). */
  tokens: string[];
}

// --- Names ---------------------------------------------------------------------------------

/**
 * Team members named in the question. A word matches a person when it sounds like their
 * first name (any spelling, English or Tamil script, a letter more or less, with endings).
 * A shared first name is narrowed by the next word, else it's ambiguous.
 */
export function matchPeople(words: string[], people: Person[]): { people: Person[]; used: Set<number>; ambiguous?: { word: string; people: Person[] } } {
  const used = new Set<number>();
  const found: Person[] = [];
  let ambiguous: { word: string; people: Person[] } | undefined;
  for (let i = 0; i < words.length; i++) {
    if (used.has(i)) continue;
    // First names only: a surname on its own ("Kumar") is too common to mean one person.
    const exact = people.filter((p) => soundKey(words[i]) === soundKey(p.fullName.split(/\s+/)[0]));
    const hits = exact.length ? exact : people.filter((p) => wordMatchesName(words[i], p.fullName.split(/\s+/)[0]));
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
    used.add(i);
    if (pick.length > 1) {
      ambiguous = ambiguous ?? { word: words[i], people: pick };
      continue;
    }
    if (!found.some((f) => f.id === pick[0].id)) found.push(pick[0]);
  }
  return { people: found, used, ambiguous: found.length ? undefined : ambiguous };
}

// --- Live names: statuses, construction stages, cities ------------------------------------------

interface Token {
  /** The word as heard (normalised). */
  raw: string;
  /** Its canonical tokens, or [] for a word the lexicon doesn't know. */
  canon: string[];
  filler: boolean;
  used: boolean;
}

/** The canonical tokens of a status or stage name ("Quote Shared" -> quote, shared). */
function nameTokens(name: string): string[] {
  return applyPhrases(normalise(name))
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => canonOf(w) ?? [w]);
}

/** Two words for the same thing inside a status name: "Price High" is also "விலை அதிகம்". */
const NAME_SYNONYMS: Record<string, string[]> = { high: ['top'], created: ['created'] };

/** Generic words that can't pick a status on their own (they need the rest of the name). */
const NOT_ALONE = new Set(['details', 'lookup', 'old', 'created', 'followup', 'shared', 'house', 'high', 'top', 'won', 'lost', 'call', 'lead', 'status']);

function tokenFits(t: Token, want: string): boolean {
  if (t.used) return false;
  if (t.canon.includes(want) || (NAME_SYNONYMS[want] ?? []).some((s) => t.canon.includes(s))) return true;
  // A name an admin added later that the lexicon doesn't know: compare by sound.
  if (t.canon.length === 0 && !t.filler && want.length >= 4) {
    const a = soundKey(t.raw);
    const b = soundKey(want);
    return a === b || (b.length >= 5 && editDistance(a, b) <= 1);
  }
  return false;
}

/**
 * The live statuses (or construction stages) named in the question. A name matches when all
 * its words are there, or its first distinctive word ("quote" -> "Quote Shared"). Names made
 * only of everyday words ("New", "Won", "Follow Up") need a "status" word next to them.
 */
function matchNames<T extends NamedRef>(tokens: Token[], refs: T[], statusCue: boolean): T[] {
  const found: { ref: T; idx: number[]; full: boolean }[] = [];
  for (const ref of refs) {
    const want = nameTokens(ref.name);
    if (want.length === 0) continue;
    const everyday = want.every((w) => SUBJECT_TOKENS.has(w) || w === 'won' || w === 'created');
    if (everyday && !statusCue) continue;
    const idx: number[] = [];
    for (const w of want) {
      const i = tokens.findIndex((t, k) => !idx.includes(k) && tokenFits(t, w));
      if (i >= 0) idx.push(i);
    }
    const full = idx.length === want.length;
    const firstAlone = !full && want.length > 1 && idx.length >= 1 && tokenFits(tokens[idx[0]], want[0]) && !NOT_ALONE.has(want[0]);
    if (full || firstAlone) found.push({ ref, idx, full });
  }
  // Prefer full names; drop a partial match whose words a full match already explains.
  const full = found.filter((f) => f.full);
  const chosen = full.length ? [...full, ...found.filter((f) => !f.full && !f.idx.some((i) => full.some((g) => g.idx.includes(i))))] : found;
  for (const c of chosen) for (const i of c.idx) tokens[i].used = true;
  return chosen.map((c) => c.ref);
}

function matchCities(tokens: Token[], cities: string[]): string[] {
  const found = new Set<string>();
  const known = (names: string[]) => {
    // Use the spellings saved on leads; an alias with no lead yet still filters (to nothing).
    const saved = cities.filter((c) => names.some((n) => soundKey(n) === soundKey(c)));
    return saved.length ? saved : names;
  };
  for (const t of tokens) {
    if (t.used || t.canon.length) continue;
    const alias = cityAliasOf(t.raw);
    if (alias) {
      known(alias).forEach((c) => found.add(c));
      t.used = true;
      continue;
    }
    if (t.filler || hasTamil(t.raw) || t.raw.length < 4) continue;
    const key = soundKey(t.raw);
    const hit = cities.filter((c) => {
      const ck = soundKey(c);
      return ck === key || (ck.length >= 6 && editDistance(ck, key) <= 1);
    });
    if (hit.length) {
      hit.forEach((c) => found.add(c));
      t.used = true;
    }
  }
  return [...found];
}

// --- Reading a question ---------------------------------------------------------------------

const SOURCE_OF: Record<string, SourceKey> = { src_meta: 'META', src_whatsapp: 'WHATSAPP', src_website: 'WEBSITE', src_referral: 'REFERRAL', src_manual: 'MANUAL', src_api: 'API' };

/** Read a question: what it asks, for which period, about whom. Never touches the database. */
export function parseQuestion(raw: string, chosenLang: AssistantLang, vocab: Vocabulary | Person[], now: Date = new Date()): ParsedQuestion {
  const v: Vocabulary = Array.isArray(vocab) ? { team: vocab, stages: [], construction: [], cities: [] } : vocab;
  const text = normalise(raw);
  const lang: AssistantLang = hasTamil(raw) ? 'ta' : chosenLang;

  // A phone number (spoken numbers often come with spaces: "98765 43210").
  const joined = text.replace(/(\d)[\s-]+(?=\d)/g, '$1');
  const phoneMatch = /\d{6,}/.exec(joined);
  const { period, rest } = parsePeriod(phoneMatch ? joined.replace(phoneMatch[0], ' ') : text, now);

  // Words -> canonical tokens. Numbers stay as they are (sump sizes); "5000l" splits.
  const words = applyPhrases(rest)
    .replace(/(\d)(l|ltr|litre|liter|லி)(?![\p{L}\p{M}])/gu, '$1 litre')
    .split(' ')
    .filter(Boolean);
  const tokens: Token[] = words.map((w) => {
    const canon = /^\d+$/.test(w) ? [w] : (canonOf(w) ?? []);
    return { raw: w, canon, filler: canon.length === 0 && isFiller(w), used: false };
  });
  const has = (c: string) => tokens.some((t) => !t.used && t.canon.includes(c));

  // Filters from the live names (statuses, construction stages, cities) and fixed values.
  const statusCue = has('status');
  const stages = matchNames(tokens, v.stages, statusCue);
  const construction = matchNames(tokens, v.construction, has('construction') || statusCue);
  const cities = matchCities(tokens, v.cities);
  const sources = [...new Set(tokens.filter((t) => !t.used && t.canon.some((c) => c in SOURCE_OF)).map((t) => SOURCE_OF[t.canon.find((c) => c in SOURCE_OF)!]))];
  const sizes = [...new Set(tokens.filter((t) => t.canon.length === 1 && /^\d+$/.test(t.canon[0]) && SUMP_SIZES.includes(Number(t.canon[0]))).map((t) => Number(t.canon[0])))];
  const product = has('microbes') ? 'MICROBES' : has('sump') || sizes.length ? 'SUMP' : undefined;
  const filters: LeadFilters = { stages, construction, sources, product, sizes, cities };
  const filterCount = stages.length + construction.length + (sources.length ? 1 : 0) + (product ? 1 : 0) + (cities.length ? 1 : 0);
  if ((stages.length || construction.length) && statusCue) tokens.filter((t) => t.canon.includes('status')).forEach((t) => (t.used = true));

  // Names: the words the lexicon doesn't know.
  const unknown = tokens.filter((t) => !t.used && t.canon.length === 0 && !t.filler && !/^\d+$/.test(t.raw) && t.raw.length >= 2);
  const matched = matchPeople(
    unknown.map((t) => t.raw),
    v.team,
  );
  const leadWords = unknown.filter((_, i) => !matched.used.has(i)).map((t) => t.raw);

  const c = new Set(tokens.filter((t) => !t.used).flatMap((t) => t.canon));
  const is = (k: string) => c.has(k);
  const self = is('self');
  const splitWord = is('personsplit');
  const splitByPerson = (splitWord && !is('source') && !is('status') && !is('construction')) || ((is('telecaller') || is('sales')) && !matched.people.length && !is('handover'));
  const team = is('team') || splitByPerson;
  const lookupCue = is('lookup');

  // --- Score every meaning ---
  const cands = new Map<Intent, Candidate>();
  const add = (cand: Candidate) => {
    const prev = cands.get(cand.intent);
    if (!prev || cand.score > prev.score) cands.set(cand.intent, cand);
  };
  if (phoneMatch) add({ intent: 'lead_lookup', score: 10 });
  if (is('call') && is('not') && !is('update') && !is('followup')) add({ intent: 'not_called', score: 7 });
  if (is('update') && is('not')) add({ intent: 'calls_not_updated', score: 7 });
  else if (is('update') && is('call')) add({ intent: 'calls_not_updated', score: 4.5 });
  if (is('followup')) add({ intent: is('overdue') || is('not') ? 'followups_overdue' : 'followups_due', score: 5.5 });
  else if (is('overdue')) add({ intent: 'followups_overdue', score: is('lead') ? 3 : 3.5 });
  const visit = is('sitevisit') || (is('site') && (is('go') || is('saw'))) || (is('go') && is('saw')) ? 5.5 : is('saw') || (is('go') && (is('lead') || matched.people.length > 0)) ? 4 : is('site') ? 3 : 0;
  if (visit) add({ intent: 'site_visits', score: visit, breakdown: splitByPerson || is('team') ? 'person' : undefined });
  if (is('handover')) add({ intent: 'handed_over', score: 5.5, breakdown: is('team') || splitWord ? 'person' : undefined });
  if (is('summary')) add({ intent: 'sales_summary', score: is('sales') || matched.people.length ? 5.5 : 3.5, breakdown: matched.people.length ? undefined : 'person' });
  if (is('won') || is('revenue')) add({ intent: 'won', score: 5 });
  if (is('top')) {
    const calls = is('call') || is('talktime') || is('connected');
    const won = is('won') || is('revenue');
    add({ intent: 'top', score: calls || won ? 6 : 4.5, top: calls && !won ? ['calls'] : won && !calls ? ['won'] : ['calls', 'won'] });
  }
  if (is('call') || is('talktime') || is('connected')) {
    add({ intent: 'calls', score: is('talktime') || is('connected') ? 5 : 4.5, metric: is('talktime') ? 'talk' : is('connected') ? 'connected' : 'calls' });
  }
  if (is('status') && !stages.length && !construction.length && !is('construction')) add({ intent: 'leads_by_status', score: is('lead') ? 4.5 : 4, breakdown: 'status' });
  if (is('construction') && !construction.length) add({ intent: 'leads_by_construction', score: is('lead') ? 4.5 : 4, breakdown: 'construction' });
  const leadSplit: Candidate['breakdown'] = is('source') && !sources.length ? 'source' : is('telecaller') && (splitWord || !matched.people.length) ? 'telecaller' : undefined;
  if (filterCount > 0) {
    // A city alone is a weak hint ("weather in Chennai"); a status, source or size is not.
    // "calls to quote shared leads": the leads are a filter on something else that is asked.
    const otherSubject = is('call') || is('talktime') || is('connected') || is('followup') || is('overdue') || visit > 0 || is('handover') || is('won');
    const strength = otherSubject ? 2.5 : is('lead') || is('created') ? 4 : stages.length || construction.length || sources.length || product ? 3.5 : 1;
    add({ intent: 'leads', score: strength + 0.5 * filterCount, breakdown: leadSplit });
  } else if (is('lead') || is('created') || leadSplit) {
    add({ intent: 'leads_created', score: is('lead') ? (is('created') ? 4.5 : 4) : leadSplit ? 4 : 2, breakdown: leadSplit });
  }
  const subject = [...cands.values()].some((x) => x.score >= 3);
  if (!phoneMatch && leadWords.length && !matched.people.length && !matched.ambiguous) {
    if (lookupCue) add({ intent: 'lead_lookup', score: 6 });
    else if (!subject && filterCount === 0) add({ intent: 'lead_lookup', score: 2, guess: true });
  } else if (!phoneMatch && lookupCue && !subject && matched.people.length === 0 && leadWords.length === 0 && filterCount === 0) {
    add({ intent: 'lead_lookup', score: 1 });
  }

  // A person or a day with nothing asked ("Prasath today?"): offer what is usually asked.
  if (![...cands.values()].some((x) => x.score >= 2) && leadWords.length === 0 && (matched.people.length || matched.ambiguous || period || self || is('howmany'))) {
    const role = matched.people[0]?.role.key ?? matched.ambiguous?.people[0].role.key;
    const usual: Intent[] = role === 'sales' ? ['site_visits', 'sales_summary', 'calls'] : role === 'telecaller' ? ['calls', 'leads_created', 'handed_over'] : ['leads_created', 'calls', 'followups_due'];
    usual.forEach((intent, i) => add({ intent, score: 2.5 - i * 0.1, metric: intent === 'calls' ? 'calls' : undefined }));
  }

  const candidates = [...cands.values()].sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const second = candidates[1];
  let decision: Decision;
  // "Hi Precon" on its own: the wake word took the greeting with it.
  if (tokens.length === 0 && /^\s*(hey|hi|hai|hello|ஹே|ஹாய்|ஹலோ)/i.test(raw)) c.add('greet');
  const social = is('greet') ? 'greeting' : is('helpme') ? 'help' : is('thanks') ? 'thanks' : is('bye') ? 'bye' : null;
  if (social && (!best || best.score < 4 || (best.guess ?? false))) decision = social;
  else if (!best) decision = 'unknown';
  else if (best.guess) decision = 'answer'; // tried as a lead name; unknown if there's no such lead
  else if (best.score >= 4 && (!second || best.score - second.score >= 0.5)) decision = 'answer';
  else if (best.score >= 2) decision = 'choices';
  else decision = 'unknown';

  const shown = decision === 'choices' ? candidates.filter((x) => x.score >= Math.max(2, best.score - 2.5) && !x.guess).slice(0, 3) : candidates;
  const pick = decision === 'answer' || decision === 'choices' ? best : undefined;
  return {
    text: raw.trim(),
    lang,
    decision,
    intent: pick?.intent ?? null,
    candidates: shown,
    period,
    metric: pick?.metric,
    top: pick?.top,
    breakdown: pick?.breakdown,
    list: is('list'),
    self,
    team,
    people: matched.people,
    ambiguous: matched.ambiguous,
    filters,
    phone: phoneMatch ? phoneMatch[0].slice(-10) : undefined,
    leadWords: pick?.intent === 'lead_lookup' && !phoneMatch ? leadWords : undefined,
    lookupGuess: pick?.guess,
    tokens: tokens.flatMap((t) => (t.used ? [`[${t.raw}]`] : t.canon.length ? t.canon : t.filler ? [] : [`?${t.raw}`])),
  };
}

// --- Saying a meaning back ------------------------------------------------------------------

const SOURCE_EN: Record<SourceKey, string> = { META: 'Facebook', WHATSAPP: 'WhatsApp', WEBSITE: 'website', REFERRAL: 'referral', MANUAL: 'manual entry', API: 'API', OTHER: 'other' };
const SOURCE_TA: Record<SourceKey, string> = { META: 'ஃபேஸ்புக்', WHATSAPP: 'வாட்ஸ்அப்', WEBSITE: 'வெப்சைட்', REFERRAL: 'ரெஃபரல்', MANUAL: 'மேனுவல்', API: 'API', OTHER: 'மற்றவை' };

/** "in Coimbatore, status Interested, from Facebook, 5000 L sump" / Tamil. Empty when no filters. */
export function filterWords(f: LeadFilters, lang: AssistantLang): string {
  const parts: string[] = [];
  const sizes = f.sizes.map((s) => (lang === 'ta' ? `${s} லிட்டர்` : `${s} litre`)).join(lang === 'ta' ? ' அல்லது ' : ' or ');
  if (lang === 'ta') {
    if (f.cities.length) parts.push(`${f.cities.join(' அல்லது ')}`);
    if (f.stages.length) parts.push(`${f.stages.map((s) => s.name).join(' அல்லது ')} ஸ்டேட்டஸ்`);
    if (f.construction.length) parts.push(`${f.construction.map((s) => s.name).join(' அல்லது ')} கட்டுமான நிலை`);
    if (f.sources.length) parts.push(`${f.sources.map((s) => SOURCE_TA[s]).join(' அல்லது ')} சோர்ஸ்`);
    if (f.product === 'MICROBES') parts.push('மைக்ரோப்ஸ்');
    else if (f.product === 'SUMP') parts.push(sizes ? `${sizes} சம்ப்` : 'சம்ப்');
    return parts.join(' ');
  }
  if (f.cities.length) parts.push(`in ${f.cities.join(' or ')}`);
  if (f.stages.length) parts.push(`with status ${f.stages.map((s) => s.name).join(' or ')}`);
  if (f.construction.length) parts.push(`at construction stage ${f.construction.map((s) => s.name).join(' or ')}`);
  if (f.sources.length) parts.push(`from ${f.sources.map((s) => SOURCE_EN[s]).join(' or ')}`);
  if (f.product === 'MICROBES') parts.push('for microbes');
  else if (f.product === 'SUMP') parts.push(sizes ? `for ${sizes} sump` : 'for sump');
  return parts.join(', ');
}

const SUBJECT_EN: Record<Intent, string> = {
  leads_created: 'New leads',
  leads: 'Leads',
  leads_by_status: 'Leads by status',
  leads_by_construction: 'Leads by construction stage',
  followups_due: 'Follow-ups due',
  followups_overdue: 'Overdue follow-ups',
  calls: 'Calls',
  handed_over: 'Leads handed to sales',
  sales_summary: 'Sales summary',
  site_visits: 'Site visits',
  won: 'Won leads',
  not_called: 'Leads not called yet',
  calls_not_updated: 'Calls not updated',
  top: 'Who is top',
  lead_lookup: 'Lead details',
};
const SUBJECT_TA: Record<Intent, string> = {
  leads_created: 'புதிய லீட்கள்',
  leads: 'லீட்கள்',
  leads_by_status: 'ஸ்டேட்டஸ் வாரியாக லீட்கள்',
  leads_by_construction: 'கட்டுமான நிலை வாரியாக லீட்கள்',
  followups_due: 'ஃபாலோ-அப்கள்',
  followups_overdue: 'நிலுவையில் உள்ள ஃபாலோ-அப்கள்',
  calls: 'கால்கள்',
  handed_over: 'சேல்ஸுக்கு ஒப்படைத்த லீட்கள்',
  sales_summary: 'சேல்ஸ் சுருக்கம்',
  site_visits: 'சைட் விசிட்கள்',
  won: 'வென்ற லீட்கள்',
  not_called: 'இன்னும் கால் செய்யாத லீட்கள்',
  calls_not_updated: 'அப்டேட் செய்யாத கால்கள்',
  top: 'யார் டாப்',
  lead_lookup: 'லீட் விவரம்',
};

/**
 * A meaning said back as a short question the engine reads the same way again (tested), used
 * for "Did you mean" choices and to show what was understood. `person` overrides the person.
 */
export function describe(q: ParsedQuestion, cand: Candidate, lang: AssistantLang, person?: Person): string {
  const who = person ?? q.people[0];
  let subject = lang === 'ta' ? SUBJECT_TA[cand.intent] : SUBJECT_EN[cand.intent];
  if (cand.intent === 'calls' && cand.metric === 'talk') subject = lang === 'ta' ? 'பேசிய நேரம்' : 'Talk time';
  if (cand.intent === 'calls' && cand.metric === 'connected') subject = lang === 'ta' ? 'கனெக்ட் ஆன கால்கள்' : 'Connected calls';
  if (cand.intent === 'top') subject = lang === 'ta' ? `${cand.top?.length === 1 ? (cand.top[0] === 'calls' ? 'கால்களில் ' : 'வென்றதில் ') : ''}யார் டாப்` : `Who is top${cand.top?.length === 1 ? (cand.top[0] === 'calls' ? ' for calls' : ' for won leads') : ''}`;
  if (cand.intent === 'lead_lookup') {
    const target = q.phone ?? (q.leadWords ?? []).join(' ');
    return lang === 'ta' ? `${target} லீட் விவரம்` : `Details of lead ${target}`;
  }
  const filters = ['leads', 'leads_created', 'calls', 'followups_due', 'followups_overdue', 'site_visits', 'won'].includes(cand.intent) ? filterWords(q.filters, lang) : '';
  const split =
    cand.breakdown === 'source' && cand.intent === 'leads_created'
      ? lang === 'ta' ? 'சோர்ஸ் வாரியாக ' : ' by source'
      : cand.breakdown === 'telecaller' && !who
        ? lang === 'ta' ? 'டெலிகாலர் வாரியாக ' : ' by telecaller'
        : cand.breakdown === 'person' && !who && cand.intent !== 'sales_summary'
          ? lang === 'ta' ? 'ஒவ்வொரு நபர் வாரியாக ' : ' by person'
          : '';
  const period = q.period ? q.period.label[lang] : '';
  if (lang === 'ta') {
    const whose = who ? `${who.fullName} ` : q.self ? 'என் ' : '';
    return [period, whose + filters, split + subject].filter((s) => s.trim()).join(' ').replace(/\s+/g, ' ').trim();
  }
  const whose = who ? ` by ${who.fullName}` : '';
  const mine = !who && q.self && !['top', 'sales_summary'].includes(cand.intent) ? 'My ' : '';
  const head = mine ? `${mine}${subject.charAt(0).toLowerCase()}${subject.slice(1)}` : subject;
  return [head + split, filters, whose.trim(), period].filter((s) => s.trim()).join(' ').replace(/\s+/g, ' ').trim();
}

/** Word order and spacing don't matter for a taught phrasing: the sorted words are its key. */
export const phrasingKey = (text: string) => normalise(text).split(' ').filter(Boolean).sort().join(' ');
