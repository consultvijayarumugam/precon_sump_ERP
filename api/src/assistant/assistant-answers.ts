// The assistant's answers: short fixed sentences in English or Tamil, numbers the Indian way
// (1,23,456; ₹4,50,000 shown, "4.5 lakh rupees" spoken). Lists speak the count and the
// first three; the screen shows them all. Pure, so every sentence is unit tested.
import type { ParsedPeriod } from './assistant-dates.js';
import { duration, indianNumber, rupees, rupeesSpoken, type AssistantLang } from './assistant-text.js';

export interface AnswerItem {
  title: string;
  detail?: string;
  /** Tapping the row opens this lead. */
  leadId?: string;
}

export interface Answer {
  /** What the screen shows. */
  text: string;
  /** What is read aloud (shorter for lists). */
  speech: string;
  items?: AnswerItem[];
}

/** Who a sentence is about. */
export type Subject = { kind: 'self' } | { kind: 'person'; name: string } | { kind: 'team' };

const TZ = () => process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata';
const MONTHS_TA = ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'];

const n = indianNumber;
const pl = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function parts(at: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ(), day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { day: Number(p.day), month: Number(p.month), hour: Number(p.hour), minute: p.minute as string };
}

/** "5 Dec" / "5 டிசம்பர்" (India date). */
export function dayText(at: Date, lang: AssistantLang): string {
  const { day, month } = parts(at);
  return lang === 'ta' ? `${day} ${MONTHS_TA[month - 1]}` : at.toLocaleDateString('en-IN', { timeZone: TZ(), day: 'numeric', month: 'short' });
}

/** "3:05 pm" / "மதியம் 3:05" (India time). */
export function timeText(at: Date, lang: AssistantLang): string {
  const { hour, minute } = parts(at);
  if (lang === 'ta') {
    const part = hour < 5 ? 'இரவு' : hour < 12 ? 'காலை' : hour < 16 ? 'மதியம்' : hour < 19 ? 'மாலை' : 'இரவு';
    return `${part} ${hour % 12 === 0 ? 12 : hour % 12}:${minute}`;
  }
  return `${hour % 12 === 0 ? 12 : hour % 12}:${minute} ${hour < 12 ? 'am' : 'pm'}`;
}

export const dayTimeText = (at: Date, lang: AssistantLang) => `${dayText(at, lang)}, ${timeText(at, lang)}`;

/** "Ramesh, Suresh and Anitha" / "Ramesh, Suresh, Anitha" + "and 4 more". */
function firstThree(names: string[], total: number, lang: AssistantLang): string {
  const shown = names.slice(0, 3);
  const more = total - shown.length;
  if (lang === 'ta') return more > 0 ? `${shown.join(', ')}, மேலும் ${n(more)}` : shown.join(', ');
  if (more > 0) return `${shown.join(', ')} and ${n(more)} more`;
  return shown.length <= 1 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** "Suresh 5, Priya 4" for a split. */
const split = (rows: { label: string; count: number }[]) => rows.map((r) => `${r.label} ${n(r.count)}`).join(', ');

const same = (text: string, items?: AnswerItem[]): Answer => ({ text, speech: text, items });

/** "Kavya" -> "Kavya அவர்கள்" (works whatever the name's ending, unlike Tamil case endings). */
const taName = (name: string) => `${name} அவர்கள்`;
const taTo = (name: string) => `${name} அவர்களுக்கு`;
const taAt = (name: string) => `${name} அவர்களிடம்`;
const taOf = (name: string) => `${name} அவர்களின்`;

// --- Fixed replies -------------------------------------------------------------------------

export function cantAnswer(lang: AssistantLang, examples: string[]): Answer {
  return lang === 'ta'
    ? { text: 'இதற்கு இன்னும் என்னால் பதில் சொல்ல முடியாது. இப்படிக் கேட்டுப் பாருங்கள்:', speech: 'இதற்கு இன்னும் என்னால் பதில் சொல்ல முடியாது.', items: examples.map((title) => ({ title })) }
    : { text: "I can't answer that yet. Try asking:", speech: "I can't answer that yet.", items: examples.map((title) => ({ title })) };
}

export function onlyYourOwn(lang: AssistantLang): Answer {
  return same(
    lang === 'ta'
      ? 'மன்னிக்கவும், உங்கள் சொந்த எண்ணிக்கைகளையும் உங்கள் லீட்களையும் மட்டுமே என்னால் சொல்ல முடியும்.'
      : 'Sorry, I can only share your own numbers and your own leads.',
  );
}

/** Two team members fit the name: ask which one, each as a tappable question. */
export function whichPerson(lang: AssistantLang, word: string, choices: { name: string; ask: string }[]): Answer {
  const names = choices.map((c) => c.name);
  const items = choices.map((c) => ({ title: c.ask }));
  return lang === 'ta'
    ? { text: `"${word}" என்ற பெயரில் ${names.length} பேர் உள்ளனர். யாரைப் பற்றி?`, speech: `${word} என்ற பெயரில் ${names.length} பேர் உள்ளனர்: ${names.join(', ')}. யாரைப் பற்றி?`, items }
    : { text: `I know more than one "${word}". Which one?`, speech: `I know more than one ${word}: ${names.join(', ')}. Which one?`, items };
}

/** Not sure what was meant: the closest meanings, each a tappable question. */
export function didYouMean(lang: AssistantLang, choices: string[]): Answer {
  const items = choices.map((title) => ({ title }));
  if (lang === 'ta') return { text: 'இதைக் கேட்கிறீர்களா?', speech: `இதைக் கேட்கிறீர்களா? ${choices.slice(0, 3).join('; அல்லது ')}?`, items };
  return { text: 'Did you mean:', speech: `Did you mean ${choices.slice(0, 3).join(', or ')}?`, items };
}

export type RoleKind = 'admin' | 'sales' | 'telecaller';

/** Example questions for the role, shown with "I can't answer that yet" (each one is tested to be understood). */
export function examples(lang: AssistantLang, role: RoleKind | boolean): string[] {
  const r: RoleKind = role === true ? 'admin' : role === false ? 'telecaller' : role;
  if (lang === 'ta') {
    if (r === 'admin') return ['இன்று எத்தனை லீட்கள் வந்தன?', 'இன்று கால்களில் யார் டாப்?', 'நிலுவையில் உள்ள ஃபாலோ-அப்கள்', 'இந்த மாதம் எத்தனை லீட்கள் வென்றோம்?', 'இந்த வாரம் சைட் விசிட் எத்தனை?'];
    if (r === 'sales') return ['இந்த வாரம் என் சைட் விசிட் எத்தனை?', 'என் நிலுவையில் உள்ள ஃபாலோ-அப்கள்', 'என் லீட்கள் ஸ்டேட்டஸ் வாரியாக', 'இந்த மாதம் எத்தனை லீட்கள் வென்றேன்?', 'இன்று என் ஃபாலோ-அப்கள்'];
    return ['இன்று நான் எத்தனை கால்கள் செய்தேன்?', 'என் நிலுவையில் உள்ள ஃபாலோ-அப்கள்', 'இன்று எத்தனை லீட்கள் வந்தன?', 'இந்த மாதம் எத்தனை லீட்கள் வென்றேன்?', 'இன்னும் கால் செய்யாத லீட்கள்'];
  }
  if (r === 'admin') return ['How many leads came in today by source?', 'Who is top today for calls?', 'Overdue follow-ups', 'Won leads and revenue this month', 'Site visits this week by salesperson'];
  if (r === 'sales') return ['My site visits this week', 'My overdue follow-ups', 'My leads by status', 'Won leads this month', 'My follow-ups today'];
  return ['How many calls did I make today?', 'My overdue follow-ups', 'How many leads did I get this week?', 'Won leads this month', 'Leads not called yet'];
}

/** A longer list for "what can I ask?" / "help". */
export function helpExamples(lang: AssistantLang, role: RoleKind): string[] {
  const more =
    lang === 'ta'
      ? role === 'admin'
        ? ['இந்த மாதம் ஃபேஸ்புக் லீட்கள்', 'கட்டுமான நிலை வாரியாக லீட்கள்', 'அப்டேட் செய்யாத கால்கள்', 'சேல்ஸ் சுருக்கம்']
        : role === 'sales'
          ? ['இந்த மாதம் என் சைட் விசிட்கள்', 'கட்டுமான நிலை வாரியாக என் லீட்கள்', 'இன்று நான் எத்தனை கால்கள் செய்தேன்?']
          : ['இன்று என் பேசிய நேரம்', 'இந்த வாரம் சேல்ஸுக்கு ஒப்படைத்த லீட்கள்', 'அப்டேட் செய்யாத கால்கள்']
      : role === 'admin'
        ? ['Leads from Facebook this month', 'Leads by construction stage', 'Calls not updated', 'Sales summary']
        : role === 'sales'
          ? ['My site visits this month', 'My leads by construction stage', 'How many calls did I make today?']
          : ['My talk time today', 'Leads I handed to sales this week', 'Calls not updated'];
  return [...examples(lang, role), ...more];
}

export function greeting(lang: AssistantLang, firstName: string, ideas: string[]): Answer {
  const items = ideas.map((title) => ({ title }));
  return lang === 'ta'
    ? { text: `வணக்கம் ${firstName}! உங்கள் லீட்கள், கால்கள், ஃபாலோ-அப்கள், சைட் விசிட்கள் பற்றிக் கேளுங்கள். உதாரணமாக:`, speech: `வணக்கம் ${firstName}! என்ன தெரிந்துகொள்ள வேண்டும்?`, items }
    : { text: `Hello ${firstName}! Ask me about your leads, calls, follow-ups and site visits. For example:`, speech: `Hello ${firstName}! What would you like to know?`, items };
}

export function help(lang: AssistantLang, ideas: string[]): Answer {
  const items = ideas.map((title) => ({ title }));
  return lang === 'ta'
    ? { text: 'இவற்றைக் கேட்கலாம் (தமிழ், ஆங்கிலம் அல்லது தங்கிலீஷில்):', speech: 'லீட்கள், கால்கள், பேசிய நேரம், ஃபாலோ-அப்கள், சைட் விசிட்கள், வென்ற லீட்கள் பற்றிக் கேட்கலாம். சில உதாரணங்கள் திரையில்.', items }
    : { text: 'You can ask about these (in English, Tamil or Tanglish):', speech: 'You can ask about leads, calls, talk time, follow-ups, site visits and won leads. Some examples are on screen.', items };
}

export const thanks = (lang: AssistantLang): Answer => same(lang === 'ta' ? 'நன்றி! வேறு ஏதாவது தெரிய வேண்டுமா?' : "You're welcome! Anything else?");
export const bye = (lang: AssistantLang): Answer => same(lang === 'ta' ? 'சரி, பிறகு சந்திப்போம்!' : 'Bye! Ask any time.');

/** A count about leads only matching some filters: a second sentence saying so. */
export function onlyFiltered(a: Answer, lang: AssistantLang, filters: string): Answer {
  if (!filters) return a;
  const note = lang === 'ta' ? ` (${filters} லீட்கள் மட்டும்.)` : ` (Only leads ${filters}.)`;
  return { ...a, text: `${a.text}${note}`, speech: `${a.speech}${note}` };
}

// --- Leads ---------------------------------------------------------------------------------

export interface Split {
  label: string;
  count: number;
}

export function leadsCreated(lang: AssistantLang, who: Subject, p: ParsedPeriod, total: number, by?: { kind: 'source' | 'telecaller'; rows: Split[] }): Answer {
  const items = by?.rows.map((r) => ({ title: r.label, detail: lang === 'ta' ? `${n(r.count)} லீட்` : pl(r.count, 'lead', 'leads') }));
  const tail = by && total > 0 ? (lang === 'ta' ? ` ${by.kind === 'source' ? 'சோர்ஸ்' : 'டெலிகாலர்'} வாரியாக: ${split(by.rows)}.` : ` By ${by.kind}: ${split(by.rows)}.`) : '';
  if (lang === 'ta') {
    const head =
      total === 0
        ? `${p.label.ta} ${who.kind === 'self' ? 'உங்களுக்கு ' : who.kind === 'person' ? `${taTo(who.name)} ` : ''}புதிய லீட்கள் எதுவும் வரவில்லை.`
        : who.kind === 'self'
          ? `${p.label.ta} உங்களுக்கு ${n(total)} புதிய லீட்கள் வந்துள்ளன.`
          : who.kind === 'person'
            ? `${p.label.ta} ${taTo(who.name)} ${n(total)} புதிய லீட்கள் வந்துள்ளன.`
            : `${p.label.ta} மொத்தம் ${n(total)} புதிய லீட்கள் வந்துள்ளன.`;
    return same(cap(head + tail), items);
  }
  const head =
    total === 0
      ? who.kind === 'self'
        ? `You got no new leads ${p.label.en}.`
        : who.kind === 'person'
          ? `${who.name} got no new leads ${p.label.en}.`
          : `No new leads came in ${p.label.en}.`
      : who.kind === 'self'
        ? `You got ${pl(total, 'new lead', 'new leads')} ${p.label.en}.`
        : who.kind === 'person'
          ? `${who.name} got ${pl(total, 'new lead', 'new leads')} ${p.label.en}.`
          : `${cap(pl(total, 'new lead', 'new leads'))} came in ${p.label.en}.`;
  return same(head + tail, items);
}

export interface LeadRowLite {
  leadId: string;
  lead: string;
  detail: string;
}

/**
 * Leads matching filters (status, stage, source, product, size, city), for a person or the
 * team, created (or closed, for won/lost statuses) in a period or at any time.
 */
export function leadsFiltered(
  lang: AssistantLang,
  who: Subject,
  filters: string,
  p: ParsedPeriod | null,
  closed: boolean,
  total: number,
  rows: LeadRowLite[],
  by?: { kind: 'source' | 'telecaller'; rows: Split[] },
  list = false,
): Answer {
  const items = by ? by.rows.map((r) => ({ title: r.label, detail: lang === 'ta' ? `${n(r.count)} லீட்` : pl(r.count, 'lead', 'leads') })) : rows.map((r) => ({ title: r.lead, detail: r.detail, leadId: r.leadId }));
  const names = rows.map((r) => r.lead);
  if (lang === 'ta') {
    const when = p ? `${p.label.ta} ${closed ? 'முடிந்த' : 'வந்த'} ` : '';
    const whose = who.kind === 'self' ? 'உங்களிடம் ' : who.kind === 'person' ? `${taAt(who.name)} ` : '';
    const what = `${filters ? `${filters} ` : ''}${when}`;
    if (total === 0) return same(`${whose}${what}லீட்கள் எதுவும் இல்லை.`);
    const head = `${whose}${what}${n(total)} லீட்கள் உள்ளன.`;
    const tail = by ? ` ${by.kind === 'source' ? 'சோர்ஸ்' : 'டெலிகாலர்'} வாரியாக: ${split(by.rows)}.` : '';
    return { text: head + tail, speech: list && !by ? `${head} ${firstThree(names, total, lang)}.` : head + tail, items };
  }
  const leads = pl(total, 'lead', 'leads');
  const when = p ? ` ${closed ? 'closed' : 'created'} ${p.label.en}` : '';
  const desc = `${filters ? ` ${filters}` : ''}${when}`;
  if (total === 0) return same(who.kind === 'self' ? `You have no leads${desc}.` : who.kind === 'person' ? `${who.name} has no leads${desc}.` : `No leads${desc}.`);
  const head = who.kind === 'self' ? `You have ${leads}${desc}.` : who.kind === 'person' ? `${who.name} has ${leads}${desc}.` : `${cap(leads)}${desc}.`;
  const tail = by ? ` By ${by.kind}: ${split(by.rows)}.` : '';
  return { text: head + tail, speech: list && !by ? `${head} ${firstThree(names, total, lang)}.` : head + tail, items };
}

export function leadsByLabel(lang: AssistantLang, who: Subject, kind: 'status' | 'construction', total: number, rows: Split[]): Answer {
  const items = rows.map((r) => ({ title: r.label, detail: lang === 'ta' ? `${n(r.count)} லீட்` : pl(r.count, 'lead', 'leads') }));
  if (lang === 'ta') {
    const whose = who.kind === 'self' ? 'உங்களிடம்' : who.kind === 'person' ? `${taAt(who.name)}` : 'மொத்தம்';
    const open = kind === 'construction' ? 'திறந்த ' : '';
    if (total === 0) return same(`${whose} ${open}லீட்கள் எதுவும் இல்லை.`);
    return same(`${whose} ${n(total)} ${open}லீட்கள் உள்ளன. ${kind === 'status' ? 'ஸ்டேட்டஸ்' : 'கட்டுமான நிலை'} வாரியாக: ${split(rows)}.`, items);
  }
  const open = kind === 'construction' ? 'open ' : '';
  const whose = who.kind === 'self' ? 'You have' : who.kind === 'person' ? `${who.name} has` : 'There are';
  if (total === 0) return same(`${whose} no ${open}leads.`);
  return same(`${whose} ${n(total)} ${open}${total === 1 ? 'lead' : 'leads'}. By ${kind === 'status' ? 'lead status' : 'construction stage'}: ${split(rows)}.`, items);
}

// --- Follow-ups ----------------------------------------------------------------------------

export interface FollowUpRow {
  leadId: string;
  lead: string;
  at: Date;
  owner?: string | null;
}

export function followUps(lang: AssistantLang, who: Subject, mode: { kind: 'due'; period: ParsedPeriod } | { kind: 'overdue' }, total: number, rows: FollowUpRow[]): Answer {
  const today = mode.kind === 'due' && mode.period.kind === 'today';
  const when = (r: FollowUpRow) => (mode.kind === 'due' && mode.period.from === mode.period.to ? timeText(r.at, lang) : dayTimeText(r.at, lang));
  const items = rows.map((r) => ({ title: r.lead, detail: [when(r), who.kind === 'team' && r.owner ? r.owner : null].filter(Boolean).join(' · '), leadId: r.leadId }));
  const spokenNames = firstThree(rows.map((r) => (mode.kind === 'due' && mode.period.from === mode.period.to ? `${r.lead} ${lang === 'ta' ? '' : 'at '}${timeText(r.at, lang)}`.replace(/\s+/g, ' ') : r.lead)), total, lang);

  if (lang === 'ta') {
    const whose = who.kind === 'self' ? 'உங்களுக்கு' : who.kind === 'person' ? `${taTo(who.name)}` : 'டீமில்';
    if (mode.kind === 'overdue') {
      if (total === 0) return same(`${whose} நிலுவையில் உள்ள ஃபாலோ-அப்கள் எதுவும் இல்லை.`);
      const head = `${whose} ${n(total)} நிலுவையில் உள்ள ஃபாலோ-அப்கள் உள்ளன. பழையவை முதலில்:`;
      return { text: head, speech: `${head} ${spokenNames}.`, items };
    }
    const label = mode.period.label.ta;
    if (total === 0) return same(`${label} ${whose} ஃபாலோ-அப்கள் எதுவும் இல்லை.`);
    const head = `${label} ${whose} ${n(total)} ஃபாலோ-அப்கள் உள்ளன:`;
    return { text: head, speech: `${head} ${spokenNames}.`, items };
  }

  const whose = who.kind === 'self' ? 'You have' : who.kind === 'person' ? `${who.name} has` : 'The team has';
  if (mode.kind === 'overdue') {
    if (total === 0) return same(`${whose} no overdue follow-ups.`);
    const head = `${whose} ${pl(total, 'overdue follow-up', 'overdue follow-ups')}, oldest first:`;
    return { text: head, speech: `${head} ${spokenNames}.`, items };
  }
  const label = today ? 'due today' : `due ${mode.period.label.en}`;
  if (total === 0) return same(`${whose} no follow-ups ${label}.`);
  const head = `${whose} ${pl(total, 'follow-up', 'follow-ups')} ${label}:`;
  return { text: head, speech: `${head} ${spokenNames}.`, items };
}

// --- Calls and talk-time ------------------------------------------------------------------

export interface CallStats {
  /** Calls logged with an outcome (the "Call" button). */
  logged: number;
  /** From the phone's call log (call tracking). */
  phoneCalls: number;
  connected: number;
  talkSeconds: number;
}

export interface PersonCalls extends CallStats {
  name: string;
}

export function calls(lang: AssistantLang, who: Subject, p: ParsedPeriod, metric: 'calls' | 'connected' | 'talk', s: CallStats, perPerson?: PersonCalls[]): Answer {
  const items = perPerson?.map((r) => ({
    title: r.name,
    detail:
      lang === 'ta'
        ? `${n(r.logged)} கால்கள் · ${n(r.connected)} கனெக்ட் · ${duration(r.talkSeconds, 'ta')}`
        : `${pl(r.logged, 'call', 'calls')} · ${n(r.connected)} connected · ${duration(r.talkSeconds, 'en')}`,
  }));
  const tracked = s.phoneCalls > 0;
  if (lang === 'ta') {
    const L = p.label.ta;
    const subj = who.kind === 'self' ? 'நீங்கள்' : who.kind === 'person' ? taName(who.name) : 'டீம் மொத்தம்';
    const did = who.kind === 'self' ? 'செய்துள்ளீர்கள்' : who.kind === 'person' ? 'செய்துள்ளார்' : 'செய்துள்ளது';
    const whose = who.kind === 'self' ? 'உங்கள்' : who.kind === 'person' ? `${taOf(who.name)}` : 'டீமின்';
    if (metric === 'talk') {
      if (!tracked) return same(`${L} ${whose} போனிலிருந்து கால்கள் எதுவும் சின்க் ஆகவில்லை, அதனால் பேசிய நேரம் தெரியவில்லை.`, items);
      return same(`${L} ${whose} பேசிய நேரம் ${duration(s.talkSeconds, 'ta')}, ${n(s.connected)} கனெக்ட் ஆன கால்களில்.`, items);
    }
    if (metric === 'connected') {
      if (!tracked) return same(`${L} ${whose} போனிலிருந்து கால்கள் எதுவும் சின்க் ஆகவில்லை.`, items);
      return same(`${L} ${whose} ${n(s.phoneCalls)} கால்களில் ${n(s.connected)} கனெக்ட் ஆனது.`, items);
    }
    const head = `${L} ${subj} ${n(s.logged)} கால்கள் ${did}.`;
    const extra = tracked ? ` போனில்: ${n(s.connected)} கனெக்ட், பேசிய நேரம் ${duration(s.talkSeconds, 'ta')}.` : '';
    return same(cap(head + extra), items);
  }
  const L = p.label.en;
  const whose = who.kind === 'self' ? 'your' : who.kind === 'person' ? `${who.name}'s` : "the team's";
  if (metric === 'talk') {
    if (!tracked) return same(`No calls have synced from ${whose} phone ${L}, so there's no talk-time yet.`, items);
    return same(`${cap(whose)} talk-time ${L} is ${duration(s.talkSeconds, 'en')}, over ${pl(s.connected, 'connected call', 'connected calls')}.`, items);
  }
  if (metric === 'connected') {
    if (!tracked) return same(`No calls have synced from ${whose} phone ${L}.`, items);
    return same(`${n(s.connected)} of ${whose} ${pl(s.phoneCalls, 'phone call', 'phone calls')} connected ${L}.`, items);
  }
  const subj = who.kind === 'self' ? 'You' : who.kind === 'person' ? who.name : 'The team';
  const head = `${subj} made ${pl(s.logged, 'call', 'calls')} ${L}.`;
  const extra = tracked ? ` From the phone: ${n(s.connected)} connected, ${duration(s.talkSeconds, 'en')} talk-time.` : '';
  return same(head + extra, items);
}

// --- Handed over, sales summary, site visits -------------------------------------------------

export function handedOver(lang: AssistantLang, who: Subject & { as?: 'telecaller' | 'sales' }, p: ParsedPeriod, total: number, bySalesperson?: Split[]): Answer {
  const items = bySalesperson?.map((r) => ({ title: r.label, detail: lang === 'ta' ? `${n(r.count)} லீட்` : pl(r.count, 'lead', 'leads') }));
  const tail = bySalesperson?.length && total > 0 ? (lang === 'ta' ? ` சேல்ஸ் நபர் வாரியாக: ${split(bySalesperson)}.` : ` By salesperson: ${split(bySalesperson)}.`) : '';
  const receives = who.kind !== 'team' && who.as === 'sales';
  if (lang === 'ta') {
    const L = p.label.ta;
    if (who.kind === 'team') return same(`${L} ${n(total)} லீட்கள் சேல்ஸுக்கு ஒப்படைக்கப்பட்டன.${tail}`, items);
    if (receives) return same(`${L} ${who.kind === 'self' ? 'உங்களுக்கு' : `${taTo(who.name)}`} ${n(total)} லீட்கள் ஒப்படைக்கப்பட்டன.`, items);
    return same(`${L} ${who.kind === 'self' ? 'நீங்கள்' : taName(who.name)} ${n(total)} லீட்களை சேல்ஸுக்கு ஒப்படைத்து${who.kind === 'self' ? 'ள்ளீர்கள்' : 'ள்ளார்'}.`, items);
  }
  const L = p.label.en;
  const leads = pl(total, 'lead', 'leads');
  if (who.kind === 'team') return same(`${cap(leads)} ${total === 1 ? 'was' : 'were'} handed to sales ${L}.${tail}`, items);
  if (receives) return same(`${cap(leads)} ${total === 1 ? 'was' : 'were'} handed to ${who.kind === 'self' ? 'you' : who.name} ${L}.`, items);
  return same(`${who.kind === 'self' ? 'You' : who.name} handed ${leads} to sales ${L}.`, items);
}

export interface SalesRow {
  name: string;
  open: number;
  won: number;
  lost: number;
  overdue: number;
}

export function salesSummary(lang: AssistantLang, who: Subject, p: ParsedPeriod, rows: SalesRow[]): Answer {
  const line = (r: SalesRow) =>
    lang === 'ta'
      ? `${r.name}: ${n(r.open)} திறந்த லீட்கள், ${p.label.ta} ${n(r.won)} வென்றது, ${n(r.lost)} இழந்தது, ${n(r.overdue)} ஃபாலோ-அப் நிலுவை`
      : `${r.name}: ${n(r.open)} open, ${n(r.won)} won and ${n(r.lost)} lost ${p.label.en}, ${pl(r.overdue, 'follow-up', 'follow-ups')} overdue`;
  if (who.kind !== 'team') {
    const r = rows[0];
    if (lang === 'ta') {
      const whose = who.kind === 'self' ? 'உங்களிடம்' : `${taAt(who.name)}`;
      return same(`${whose} ${n(r.open)} திறந்த லீட்கள் உள்ளன. ${p.label.ta} ${n(r.won)} வென்றது, ${n(r.lost)} இழந்தது. ${n(r.overdue)} ஃபாலோ-அப்கள் நிலுவையில் உள்ளன.`);
    }
    const whose = who.kind === 'self' ? 'You have' : `${who.name} has`;
    return same(`${whose} ${n(r.open)} open ${r.open === 1 ? 'lead' : 'leads'}; ${n(r.won)} won and ${n(r.lost)} lost ${p.label.en}; ${pl(r.overdue, 'follow-up', 'follow-ups')} overdue.`);
  }
  const items = rows.map((r) => ({
    title: r.name,
    detail: lang === 'ta' ? `${n(r.open)} திறந்த · ${n(r.won)} வென்றது · ${n(r.lost)} இழந்தது · ${n(r.overdue)} நிலுவை` : `${n(r.open)} open · ${n(r.won)} won · ${n(r.lost)} lost · ${n(r.overdue)} overdue`,
  }));
  if (rows.length === 0) return same(lang === 'ta' ? 'சேல்ஸ் டீமில் யாரும் இல்லை.' : 'There is no one in the sales team yet.');
  const head = lang === 'ta' ? `${p.label.ta} சேல்ஸ் சுருக்கம்:` : `Sales summary, ${p.label.en}:`;
  return { text: head, speech: `${head} ${rows.slice(0, 3).map(line).join('. ')}${rows.length > 3 ? (lang === 'ta' ? `. மேலும் ${n(rows.length - 3)} பேர் திரையில்.` : `. ${n(rows.length - 3)} more on screen.`) : '.'}`, items };
}

export function siteVisits(lang: AssistantLang, who: Subject, p: ParsedPeriod, total: number, byPerson?: Split[], visitRows?: AnswerItem[]): Answer {
  const items = byPerson?.map((r) => ({ title: r.label, detail: lang === 'ta' ? `${n(r.count)} விசிட்` : pl(r.count, 'visit', 'visits') })) ?? visitRows;
  const tail = byPerson?.length && total > 0 ? (lang === 'ta' ? ` நபர் வாரியாக: ${split(byPerson)}.` : ` By salesperson: ${split(byPerson)}.`) : '';
  if (lang === 'ta') {
    const subj = who.kind === 'self' ? 'நீங்கள்' : who.kind === 'person' ? taName(who.name) : 'டீம் மொத்தம்';
    const did = who.kind === 'self' ? 'செய்துள்ளீர்கள்' : who.kind === 'person' ? 'செய்துள்ளார்' : 'செய்துள்ளது';
    return same(`${p.label.ta} ${subj} ${n(total)} சைட் விசிட்கள் ${did}.${tail}`, items);
  }
  const visits = pl(total, 'site visit', 'site visits');
  if (who.kind === 'team') return same(`${cap(visits)} ${p.label.en}.${tail}`, items);
  return same(`${who.kind === 'self' ? 'You' : who.name} made ${visits} ${p.label.en}.`, items);
}

// --- Won and revenue -------------------------------------------------------------------------

export interface WonRow {
  leadId: string;
  lead: string;
  at: Date;
  owner?: string | null;
}

export function won(lang: AssistantLang, who: Subject, p: ParsedPeriod, total: number, revenue: number | null, rows: WonRow[]): Answer {
  const items = rows.map((r) => ({ title: r.lead, detail: [dayText(r.at, lang), who.kind === 'team' ? r.owner : null].filter(Boolean).join(' · '), leadId: r.leadId }));
  if (lang === 'ta') {
    const subj = who.kind === 'self' ? 'நீங்கள்' : who.kind === 'person' ? taName(who.name) : 'டீம்';
    const did = who.kind === 'self' ? 'வென்றுள்ளீர்கள்' : who.kind === 'person' ? 'வென்றுள்ளார்' : 'வென்றுள்ளது';
    const head = total === 0 ? `${p.label.ta} ${subj} எந்த லீடையும் இன்னும் வெல்லவில்லை.` : `${p.label.ta} ${subj} ${n(total)} லீட்களை ${did}.`;
    const money = revenue === null ? '' : ` வருவாய் ${rupees(revenue)}.`;
    const moneySpoken = revenue === null ? '' : ` வருவாய் ${rupeesSpoken(revenue, 'ta')}.`;
    return { text: head + money, speech: head + moneySpoken, items };
  }
  const subj = who.kind === 'self' ? 'You' : who.kind === 'person' ? who.name : 'The team';
  const head = total === 0 ? `${subj} won no leads ${p.label.en}.` : `${subj} won ${pl(total, 'lead', 'leads')} ${p.label.en}.`;
  const money = revenue === null ? '' : ` Revenue: ${rupees(revenue)}.`;
  const moneySpoken = revenue === null ? '' : ` Revenue: ${rupeesSpoken(revenue, 'en')}.`;
  return { text: head + money, speech: head + moneySpoken, items };
}

// --- Not called, not updated, top --------------------------------------------------------------

export interface LeadRow {
  leadId: string;
  lead: string;
  at: Date;
  owner?: string | null;
}

export function notCalled(lang: AssistantLang, who: Subject, total: number, rows: LeadRow[]): Answer {
  const items = rows.map((r) => ({ title: r.lead, detail: [lang === 'ta' ? `${dayText(r.at, lang)} முதல்` : `since ${dayText(r.at, lang)}`, who.kind === 'team' ? r.owner : null].filter(Boolean).join(' · '), leadId: r.leadId }));
  const names = firstThree(rows.map((r) => r.lead), total, lang);
  if (lang === 'ta') {
    const whose = who.kind === 'self' ? 'நீங்கள்' : who.kind === 'person' ? taName(who.name) : 'டீம்';
    if (total === 0) return same(`${whose} அழைக்காத புதிய லீட்கள் எதுவும் இல்லை.`);
    const head = `${whose} இன்னும் அழைக்காத ${n(total)} லீட்கள் உள்ளன. பழையவை முதலில்:`;
    return { text: head, speech: `${head} ${names}.`, items };
  }
  const whose = who.kind === 'self' ? 'You have' : who.kind === 'person' ? `${who.name} has` : 'The team has';
  if (total === 0) return same(`${whose} no new leads waiting for a first call.`);
  const head = `${whose} ${pl(total, 'lead', 'leads')} not called yet, oldest first:`;
  return { text: head, speech: `${head} ${names}.`, items };
}

export function notUpdated(lang: AssistantLang, who: Subject, total: number, rows: LeadRow[]): Answer {
  const items = rows.map((r) => ({ title: r.lead, detail: [lang === 'ta' ? `அழைத்தது ${dayTimeText(r.at, lang)}` : `called ${dayTimeText(r.at, lang)}`, who.kind === 'team' ? r.owner : null].filter(Boolean).join(' · '), leadId: r.leadId }));
  const names = firstThree(rows.map((r) => r.lead), total, lang);
  if (lang === 'ta') {
    const whose = who.kind === 'self' ? 'நீங்கள்' : who.kind === 'person' ? taName(who.name) : 'டீம்';
    if (total === 0) return same(`${whose} அப்டேட் செய்யாத கால்கள் எதுவும் இல்லை.`);
    const head = `${whose} அப்டேட் செய்யாத ${n(total)} கால்கள் உள்ளன:`;
    return { text: head, speech: `${head} ${names}.`, items };
  }
  const whose = who.kind === 'self' ? 'You have' : who.kind === 'person' ? `${who.name} has` : 'The team has';
  if (total === 0) return same(`${whose} no calls waiting for an update.`);
  const head = `${whose} ${pl(total, 'call', 'calls')} not updated with an outcome:`;
  return { text: head, speech: `${head} ${names}.`, items };
}

export function top(lang: AssistantLang, p: ParsedPeriod, board: { kind: 'calls' | 'won'; rows: Split[] }[]): Answer {
  const sentences: string[] = [];
  const items: AnswerItem[] = [];
  for (const b of board) {
    const rows = b.rows.filter((r) => r.count > 0);
    const unit = (c: number) => (b.kind === 'calls' ? (lang === 'ta' ? `${n(c)} கால்கள்` : pl(c, 'call', 'calls')) : lang === 'ta' ? `${n(c)} லீட்கள்` : pl(c, 'won lead', 'won leads'));
    items.push(...rows.map((r, i) => ({ title: `${i + 1}. ${r.label}`, detail: `${lang === 'ta' ? (b.kind === 'calls' ? 'கால்கள்' : 'வெற்றி') : b.kind === 'calls' ? 'Calls' : 'Won'}: ${n(r.count)}` })));
    if (rows.length === 0) {
      sentences.push(
        lang === 'ta'
          ? `${p.label.ta} ${b.kind === 'calls' ? 'கால்கள் எதுவும் பதிவாகவில்லை' : 'லீட்கள் எதுவும் வெல்லப்படவில்லை'}.`
          : `No ${b.kind === 'calls' ? 'calls logged' : 'leads won'} ${p.label.en} yet.`,
      );
      continue;
    }
    const tied = rows.filter((r) => r.count === rows[0].count);
    const next = rows.slice(tied.length, tied.length + 2);
    if (lang === 'ta') {
      const what = b.kind === 'calls' ? 'கால்களில்' : 'வெற்றிகளில்';
      const lead = tied.length > 1 ? `${tied.map((r) => r.label).join(', ')} சமமாக முதலிடம்` : `${taName(rows[0].label)} முதலிடம்`;
      sentences.push(`${p.label.ta} ${what} ${lead}: ${unit(rows[0].count)}.${next.length ? ` அடுத்து ${split(next)}.` : ''}`);
    } else {
      const what = b.kind === 'calls' ? 'calls' : 'wins';
      const lead = tied.length > 1 ? `${tied.map((r) => r.label).join(' and ')} are tied on top for ${what} ${p.label.en}` : `${rows[0].label} is top for ${what} ${p.label.en}`;
      sentences.push(`${lead} with ${unit(rows[0].count)}.${next.length ? ` Then ${split(next)}.` : ''}`);
    }
  }
  return same(sentences.join(' '), items);
}

// --- One lead ------------------------------------------------------------------------------------

export interface LeadFacts {
  id: string;
  name: string;
  phone: string;
  city: string | null;
  status: string;
  construction: string | null;
  owner: string | null;
  lastRemark: { at: Date; author: string | null; text: string } | null;
  nextFollowUp: Date | null;
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export function leadDetails(lang: AssistantLang, l: LeadFacts): Answer {
  const item = { title: l.name, detail: [l.phone, l.city].filter(Boolean).join(' · '), leadId: l.id };
  if (lang === 'ta') {
    const parts = [
      `${l.name}: ஸ்டேட்டஸ் ${l.status}`,
      `கட்டுமான நிலை ${l.construction ?? 'தெரியவில்லை'}`,
      l.owner ? `பொறுப்பு ${l.owner}` : 'யாருக்கும் ஒதுக்கப்படவில்லை',
    ].join(', ');
    const remark = l.lastRemark ? ` கடைசி குறிப்பு (${dayText(l.lastRemark.at, 'ta')}${l.lastRemark.author ? `, ${l.lastRemark.author}` : ''}): ${l.lastRemark.text}` : ' குறிப்பு எதுவும் இல்லை.';
    const next = l.nextFollowUp ? ` அடுத்த ஃபாலோ-அப்: ${dayTimeText(l.nextFollowUp, 'ta')}.` : ' அடுத்த ஃபாலோ-அப் எதுவும் திட்டமிடப்படவில்லை.';
    const spokenRemark = l.lastRemark ? ` கடைசி குறிப்பு: ${clip(l.lastRemark.text, 140)}` : '';
    return { text: `${parts}.${remark}${next}`, speech: `${parts}.${spokenRemark}${next}`, items: [item] };
  }
  const parts = [`${l.name}: status ${l.status}`, `construction ${l.construction ?? 'not known'}`, l.owner ? `with ${l.owner}` : 'not assigned'].join(', ');
  const remark = l.lastRemark ? ` Last remark (${dayText(l.lastRemark.at, 'en')}${l.lastRemark.author ? `, ${l.lastRemark.author}` : ''}): ${l.lastRemark.text}` : ' No remarks yet.';
  const next = l.nextFollowUp ? ` Next follow-up: ${dayTimeText(l.nextFollowUp, 'en')}.` : ' No follow-up planned.';
  const spokenRemark = l.lastRemark ? ` Last remark: ${clip(l.lastRemark.text, 140)}` : '';
  return { text: `${parts}.${remark}${next}`, speech: `${parts}.${spokenRemark}${next}`, items: [item] };
}

export function leadMatches(lang: AssistantLang, query: string, total: number, rows: { id: string; name: string; phone: string; city: string | null; status: string }[]): Answer {
  const items = rows.map((r) => ({ title: r.name, detail: [r.phone, r.city, r.status].filter(Boolean).join(' · '), leadId: r.id }));
  if (total === 0) {
    return same(lang === 'ta' ? `"${query}" என்ற லீட் உங்கள் லீட்களில் கிடைக்கவில்லை.` : `I couldn't find a lead matching "${query}" among your leads.`);
  }
  const names = firstThree(rows.map((r) => r.name), total, lang);
  const head = lang === 'ta' ? `"${query}" என்று ${n(total)} லீட்கள் உள்ளன. ஒன்றைத் தொட்டுத் திறக்கவும்:` : `I found ${n(total)} leads matching "${query}". Tap one to open it:`;
  return { text: head, speech: `${head.replace(/:$/, '.')} ${names}.`, items };
}
