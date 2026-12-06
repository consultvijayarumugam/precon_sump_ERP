import * as A from './assistant-answers.js';
import { parsePeriod } from './assistant-dates.js';
import { matchPeople, parseQuestion, type Intent, type Person } from './assistant-intents.js';
import { duration, indianNumber, normalise, rupees, rupeesSpoken, soundKey, stripWakeWord, tamilSingular, tamilToLatin, wordMatchesName } from './assistant-text.js';

// Sat 5 Dec 2026, 1:30 am India time (still 4 Dec in UTC): "today" must be the India date.
const NOW = new Date('2026-12-04T20:00:00Z');
const TEAM: Person[] = [
  { id: 'a1', fullName: 'Asha Admin', role: { key: 'admin' } },
  { id: 't1', fullName: 'Kavya R', role: { key: 'telecaller' } },
  { id: 't2', fullName: 'Tara Devi', role: { key: 'telecaller' } },
  { id: 's1', fullName: 'Suresh Kumar', role: { key: 'sales' } },
  { id: 's2', fullName: 'Priya Ganesh', role: { key: 'sales' } },
];
const ask = (text: string, lang: 'en' | 'ta' = 'en') => parseQuestion(text, lang, TEAM, NOW);

describe('cleaning the question', () => {
  it('drops "Hey Precon" in English and Tamil', () => {
    expect(stripWakeWord('Hey Precon, how many calls today?')).toBe('how many calls today?');
    expect(stripWakeWord('hey pre con calls today')).toBe('calls today');
    expect(stripWakeWord('ஹே ப்ரீகான் இன்று எத்தனை கால்கள்')).toBe('இன்று எத்தனை கால்கள்');
    expect(stripWakeWord('ஹே பிரீகான், இன்று கால்கள்')).toBe('இன்று கால்கள்');
    expect(stripWakeWord('How is precon doing')).toBe('How is precon doing');
  });

  it('lower-cases and drops punctuation, keeping Tamil letters and dates', () => {
    expect(normalise("Kavya's calls, today?")).toBe('kavyas calls today');
    expect(normalise('Leads on 5/12/2026!')).toBe('leads on 5/12/2026');
    expect(normalise('Follow-ups due')).toBe('follow ups due');
    expect(normalise('இன்று எத்தனை லீட்கள்?')).toBe('இன்று எத்தனை லீட்கள்');
  });
});

describe('names in Tamil script and spelling variants', () => {
  it('reads Tamil letters as English ones', () => {
    expect(tamilToLatin('கவ்யா')).toBe('kavyaa');
    expect(tamilToLatin('ஃபாலோ')).toBe('faalo');
  });

  it('folds the spellings Indian names disagree on', () => {
    expect(soundKey('Meena')).toBe(soundKey('மீனா'));
    expect(soundKey('Ganesh')).toBe(soundKey('கணேஷ்'));
    expect(soundKey('Deepa')).toBe(soundKey('தீபா'));
    expect(soundKey('Balaji')).toBe(soundKey('பாலாஜி'));
    expect(soundKey('Suresh')).toBe(soundKey('சுரேஷ்'));
  });

  it('matches a name with its endings, but not a different name', () => {
    expect(wordMatchesName('kavyas', 'Kavya')).toBe(true);
    expect(wordMatchesName('கவ்யாவின்', 'Kavya')).toBe(true);
    expect(wordMatchesName('கவ்யாவுக்கு', 'Kavya')).toBe(true);
    expect(wordMatchesName('பிரியா', 'Priya')).toBe(true);
    expect(wordMatchesName('rajesh', 'Raj')).toBe(false);
    expect(wordMatchesName('tara', 'Kavya')).toBe(false);
  });

  it('picks a team member, and flags a first name shared by two people', () => {
    expect(matchPeople(['suresh'], TEAM).people.map((p) => p.id)).toEqual(['s1']);
    expect(matchPeople(['சுரேஷ்'], TEAM).people.map((p) => p.id)).toEqual(['s1']);
    const twoKavyas = [...TEAM, { id: 't9', fullName: 'Kavya S', role: { key: 'telecaller' } }];
    const r = matchPeople(['kavya'], twoKavyas);
    expect(r.people).toEqual([]);
    expect(r.ambiguous?.people.map((p) => p.id).sort((a, b) => a.localeCompare(b))).toEqual(['t1', 't9']);
    expect(matchPeople(['kavya', 's'], twoKavyas).people.map((p) => p.id)).toEqual(['t9']);
  });
});

describe('dates (India time)', () => {
  const at = (text: string) => parsePeriod(normalise(text), NOW).period;

  it('today and yesterday are India days, even when UTC is still on the day before', () => {
    expect(at('calls today')).toMatchObject({ kind: 'today', from: '2026-12-05', to: '2026-12-05' });
    expect(at('இன்று கால்கள்')).toMatchObject({ kind: 'today', from: '2026-12-05' });
    expect(at('inniki calls')).toMatchObject({ kind: 'today', from: '2026-12-05' });
    expect(at('yesterday')).toMatchObject({ from: '2026-12-04', to: '2026-12-04' });
    expect(at('நேற்று கால்கள்')).toMatchObject({ kind: 'yesterday', from: '2026-12-04' });
    expect(at('nethu leads')).toMatchObject({ kind: 'yesterday' });
    expect(at('day before yesterday')).toMatchObject({ from: '2026-12-03', to: '2026-12-03' });
    expect(at('நாளை ஃபாலோ அப்')).toMatchObject({ kind: 'tomorrow', from: '2026-12-06' });
  });

  it('weeks start on Monday; months run from the 1st', () => {
    expect(at('this week')).toMatchObject({ from: '2026-11-30', to: '2026-12-05' });
    expect(at('இந்த வாரம்')).toMatchObject({ kind: 'this_week', from: '2026-11-30' });
    expect(at('last week')).toMatchObject({ from: '2026-11-23', to: '2026-11-29' });
    expect(at('போன வாரம்')).toMatchObject({ kind: 'last_week' });
    expect(at('this month')).toMatchObject({ from: '2026-12-01', to: '2026-12-05' });
    expect(at('இந்த மாதம்')).toMatchObject({ kind: 'this_month' });
    expect(at('last month')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(at('pona maasam')).toMatchObject({ kind: 'last_month' });
    expect(at('last 7 days')).toMatchObject({ from: '2026-11-29', to: '2026-12-05', kind: 'last_days' });
    expect(at('கடந்த 3 நாட்களில்')).toMatchObject({ from: '2026-12-03', to: '2026-12-05' });
  });

  it('a specific date, written any common way, and a range of two', () => {
    expect(at('leads on 3 December')).toMatchObject({ kind: 'day', from: '2026-12-03', to: '2026-12-03' });
    expect(at('dec 3rd')).toMatchObject({ from: '2026-12-03' });
    expect(at('3/12/2026')).toMatchObject({ from: '2026-12-03' });
    expect(at('2026-12-03')).toMatchObject({ from: '2026-12-03' });
    expect(at('டிசம்பர் 3')).toMatchObject({ from: '2026-12-03' });
    expect(at('3 டிசம்பர் அன்று')).toMatchObject({ from: '2026-12-03' });
    expect(at('3ஆம் தேதி')).toMatchObject({ from: '2026-12-03' });
    // A date later in the year without a year means last year.
    expect(at('25 december')).toMatchObject({ from: '2025-12-25' });
    expect(at('from 1 dec to 4 dec')).toMatchObject({ kind: 'range', from: '2026-12-01', to: '2026-12-04' });
    expect(at('1 டிசம்பர் முதல் 4 டிசம்பர் வரை')).toMatchObject({ kind: 'range', from: '2026-12-01', to: '2026-12-04' });
    expect(at('on monday')).toMatchObject({ kind: 'day', from: '2026-11-30' });
    expect(at('திங்கள் அன்று')).toMatchObject({ from: '2026-11-30' });
    expect(at('how many calls')).toBeNull();
  });

  it('labels say the period in both languages', () => {
    expect(at('3 dec')!.label).toEqual({ en: 'on 3 Dec', ta: '3 டிசம்பர் அன்று' });
    expect(at('from 1 dec to 4 dec')!.label.ta).toBe('1 டிசம்பர் முதல் 4 டிசம்பர் வரை');
  });
});

describe('intents in English, Tamil and Tanglish', () => {
  const cases: [Intent, string[]][] = [
    ['leads_created', ['How many leads came in today?', 'new leads this week', 'இன்று எத்தனை லீட்கள் வந்தன?', 'inniki ethana leads vandhuchu', 'இந்த வாரம் புதிய லீட்கள்']],
    ['leads_by_status', ['my leads by status', 'leads by lead status', 'லீட் ஸ்டேட்டஸ் வாரியாக', 'pipeline status']],
    ['leads_by_construction', ['leads by construction stage', 'கட்டுமான நிலை வாரியாக லீட்கள்', 'construction stage wise']],
    ['followups_due', ['my follow-ups due today', 'follow ups tomorrow', 'இன்று என் ஃபாலோ அப்', 'inniki callback evlo']],
    ['followups_overdue', ['overdue follow-ups', 'pending callbacks', 'நிலுவையில் உள்ள ஃபாலோ அப்கள்', 'follow up pannatha leads']],
    ['calls', ['How many calls did I make today?', 'my talk time this week', 'connected calls yesterday', 'இன்று நான் எத்தனை கால்கள் செய்தேன்?', 'இன்று பேசிய நேரம்', 'inniki ethana calls panninen']],
    ['handed_over', ['leads handed to sales today', 'how many did I hand over this week', 'சேல்ஸுக்கு ஒப்படைத்த லீட்கள்', 'handover evlo']],
    ['sales_summary', ['sales summary', 'salesperson status summary this month', 'சேல்ஸ் டீம் சுருக்கம்', 'how is suresh doing']],
    ['site_visits', ['site visits today', 'how many site visits this week by salesperson', 'இன்று சைட் விசிட் எத்தனை', 'site ku ethana visit']],
    ['won', ['won leads this month', 'revenue this month', 'இந்த மாதம் எத்தனை லீட்கள் வென்றோம்?', 'இந்த மாத வருவாய்', 'intha maasam ethana deals close aachu']],
    ['not_called', ['leads not called yet', 'which leads have I not called', 'இன்னும் கால் செய்யாத லீட்கள்', 'call pannatha leads']],
    ['calls_not_updated', ['calls not updated', 'அப்டேட் செய்யாத கால்கள்', 'update pannatha calls']],
    ['top', ['who is top today for calls', 'top performer this week', 'இன்று கால்களில் யார் டாப்?', 'yaaru top inniki']],
    ['lead_lookup', ['details of Ramesh', 'status of lead Ramesh Kumar', 'ரமேஷ் லீட் விவரம்', '98765 43210', 'ramesh pathi sollu']],
  ];
  for (const [intent, questions] of cases) {
    for (const question of questions) {
      it(`${intent}: "${question}"`, () => {
        expect(ask(question).intent).toBe(intent);
      });
    }
  }

  it('answers in Tamil when the question has Tamil script, whatever the switch says', () => {
    expect(ask('இன்று எத்தனை கால்கள்', 'en').lang).toBe('ta');
    expect(ask('calls today', 'ta').lang).toBe('ta');
    expect(ask('calls today', 'en').lang).toBe('en');
  });

  it('reads the details each intent needs', () => {
    expect(ask('my talk time this week')).toMatchObject({ metric: 'talk', self: true, period: { kind: 'this_week' } });
    expect(ask('connected calls')).toMatchObject({ metric: 'connected' });
    expect(ask('leads by source this week')).toMatchObject({ intent: 'leads_created', breakdown: 'source' });
    expect(ask('leads today by telecaller')).toMatchObject({ intent: 'leads_created', breakdown: 'telecaller', team: true });
    expect(ask('who is top for won leads').top).toEqual(['won']);
    expect(ask('who is top today').top).toEqual(['calls', 'won']);
    expect(ask('details of 98765 43210').phone).toBe('9876543210');
    expect(ask('status of lead Ramesh Kumar').leadWords).toEqual(['ramesh', 'kumar']);
  });

  it('finds the person a question is about, in English or Tamil', () => {
    expect(ask("Kavya's calls today").people.map((p) => p.id)).toEqual(['t1']);
    expect(ask('how many calls did kavya make yesterday')).toMatchObject({ intent: 'calls', people: [{ id: 't1' }], period: { kind: 'yesterday' } });
    expect(ask('இன்று கவ்யா எத்தனை கால்கள் செய்தார்')).toMatchObject({ intent: 'calls', people: [{ id: 't1' }] });
    expect(ask('சுரேஷ் இந்த மாதம் எத்தனை லீட்கள் வென்றார்')).toMatchObject({ intent: 'won', people: [{ id: 's1' }] });
    expect(ask('site visits by priya this week').people.map((p) => p.id)).toEqual(['s2']);
  });

  it('a bare name is tried as a lead; questions it has no words for are unknown', () => {
    expect(ask('Ramesh Kumar')).toMatchObject({ intent: 'lead_lookup', lookupGuess: true });
    // Leftover words are only a guess at a lead's name: if no lead has that name, it's unknown (and logged).
    for (const q of ['what is the weather like in Chennai tomorrow', 'tell me a joke please', 'please open the gate']) {
      const parsed = ask(q);
      expect(parsed.intent === null || parsed.lookupGuess === true, q).toBe(true);
    }
    expect(ask('').intent).toBeNull();
    expect(ask('how are you')).toMatchObject({ intent: null, decision: 'greeting' });
  });

  it('every example question shown to people is understood', () => {
    for (const lang of ['en', 'ta'] as const) {
      for (const admin of [true, false]) {
        for (const example of A.examples(lang, admin)) {
          const q = ask(example, lang);
          expect(q.intent, example).not.toBeNull();
          expect(q.intent, example).not.toBe('lead_lookup');
          expect(q.lang).toBe(lang);
        }
      }
    }
  });
});

describe('answers', () => {
  const today = parsePeriod('today', NOW).period!;
  const month = parsePeriod('this month', NOW).period!;

  it('numbers and money the Indian way; money spoken in lakh and crore', () => {
    expect(indianNumber(123456)).toBe('1,23,456');
    expect(rupees(450000)).toBe('₹4,50,000');
    expect(rupeesSpoken(450000, 'en')).toBe('4.5 lakh rupees');
    expect(rupeesSpoken(12500000, 'ta')).toBe('1.3 கோடி ரூபாய்');
    expect(rupeesSpoken(8500, 'en')).toBe('8,500 rupees');
    expect(duration(3725, 'en')).toBe('1 hr 2 min');
    expect(duration(3725, 'ta')).toBe('1 மணி 2 நிமிடம்');
    expect(duration(42, 'en')).toBe('42 sec');
  });

  it('calls: own, a person, the team; Tamil too', () => {
    const s = { logged: 1234, phoneCalls: 40, connected: 30, talkSeconds: 3725 };
    expect(A.calls('en', { kind: 'self' }, today, 'calls', s).text).toBe('You made 1,234 calls today. From the phone: 30 connected, 1 hr 2 min talk-time.');
    expect(A.calls('en', { kind: 'person', name: 'Kavya' }, today, 'talk', s).text).toBe("Kavya's talk-time today is 1 hr 2 min, over 30 connected calls.");
    expect(A.calls('en', { kind: 'self' }, today, 'calls', { ...s, phoneCalls: 0, connected: 0, talkSeconds: 0 }).text).toBe('You made 1,234 calls today.');
    expect(A.calls('ta', { kind: 'self' }, today, 'calls', s).text).toBe('இன்று நீங்கள் 1,234 கால்கள் செய்துள்ளீர்கள். போனில்: 30 கனெக்ட், பேசிய நேரம் 1 மணி 2 நிமிடம்.');
    expect(A.calls('ta', { kind: 'person', name: 'Kavya' }, today, 'calls', s).text).toContain('Kavya அவர்கள் 1,234 கால்கள் செய்துள்ளார்');
    expect(A.calls('en', { kind: 'self' }, today, 'calls', { logged: 1, phoneCalls: 0, connected: 0, talkSeconds: 0 }).text).toBe('You made 1 call today.');
  });

  it('lists speak the count and the first three; the screen gets every row with its lead', () => {
    const rows = ['Ramesh', 'Anitha', 'Joseph', 'Lakshmi', 'Ravi'].map((lead, i) => ({ leadId: `l${i}`, lead, at: new Date(`2026-12-0${i + 1}T05:00:00Z`) }));
    const a = A.followUps('en', { kind: 'self' }, { kind: 'overdue' }, 7, rows);
    expect(a.text).toBe('You have 7 overdue follow-ups, oldest first:');
    expect(a.speech).toBe('You have 7 overdue follow-ups, oldest first: Ramesh, Anitha, Joseph and 4 more.');
    expect(a.items).toHaveLength(5);
    expect(a.items![0]).toMatchObject({ title: 'Ramesh', leadId: 'l0' });
    const ta = A.followUps('ta', { kind: 'self' }, { kind: 'overdue' }, 7, rows);
    expect(ta.speech).toBe('உங்களுக்கு 7 நிலுவையில் உள்ள ஃபாலோ-அப்கள் உள்ளன. பழையவை முதலில்: Ramesh, Anitha, Joseph, மேலும் 4.');
    const due = A.followUps('en', { kind: 'self' }, { kind: 'due', period: today }, 2, rows.slice(0, 2));
    expect(due.speech).toBe('You have 2 follow-ups due today: Ramesh at 10:30 am and Anitha at 10:30 am.');
    expect(A.followUps('ta', { kind: 'self' }, { kind: 'due', period: today }, 1, rows.slice(0, 1)).speech).toBe('இன்று உங்களுக்கு 1 ஃபாலோ-அப்கள் உள்ளன: Ramesh காலை 10:30.');
  });

  it('won leads with revenue shown in rupees and spoken in lakh', () => {
    const a = A.won('en', { kind: 'team' }, month, 12, 450000, []);
    expect(a.text).toBe('The team won 12 leads this month. Revenue: ₹4,50,000.');
    expect(a.speech).toBe('The team won 12 leads this month. Revenue: 4.5 lakh rupees.');
    expect(A.won('ta', { kind: 'self' }, month, 3, null, []).text).toBe('இந்த மாதம் நீங்கள் 3 லீட்களை வென்றுள்ளீர்கள்.');
  });

  it('who is top, including a tie', () => {
    const board = [{ kind: 'calls' as const, rows: [{ label: 'Kavya', count: 42 }, { label: 'Tara', count: 30 }, { label: 'Arjun', count: 21 }] }];
    expect(A.top('en', today, board).text).toBe('Kavya is top for calls today with 42 calls. Then Tara 30, Arjun 21.');
    expect(A.top('ta', today, board).text).toBe('இன்று கால்களில் Kavya அவர்கள் முதலிடம்: 42 கால்கள். அடுத்து Tara 30, Arjun 21.');
    const tie = [{ kind: 'won' as const, rows: [{ label: 'Suresh', count: 2 }, { label: 'Priya', count: 2 }] }];
    expect(A.top('en', today, tie).text).toBe('Suresh and Priya are tied on top for wins today with 2 won leads.');
    expect(A.top('en', today, [{ kind: 'won', rows: [] }]).text).toBe('No leads won today yet.');
  });

  it('a lead: status, construction, owner, last remark, next follow-up', () => {
    const facts: A.LeadFacts = {
      id: 'l1', name: 'Ramesh Kumar', phone: '9876543210', city: 'Madurai', status: 'Interested', construction: 'Foundation', owner: 'Suresh Kumar',
      lastRemark: { at: new Date('2026-12-03T06:00:00Z'), author: 'Kavya R', text: 'Wants 5000 L, call after Pongal' }, nextFollowUp: new Date('2026-12-07T05:30:00Z'),
    };
    expect(A.leadDetails('en', facts).text).toBe(
      'Ramesh Kumar: status Interested, construction Foundation, with Suresh Kumar. Last remark (3 Dec, Kavya R): Wants 5000 L, call after Pongal Next follow-up: 7 Dec, 11:00 am.',
    );
    expect(A.leadDetails('ta', facts).text).toContain('அடுத்த ஃபாலோ-அப்: 7 டிசம்பர், காலை 11:00.');
    expect(A.leadDetails('en', { ...facts, lastRemark: null, nextFollowUp: null, owner: null, construction: null }).text).toBe(
      'Ramesh Kumar: status Interested, construction not known, not assigned. No remarks yet. No follow-up planned.',
    );
  });

  it('refusal, unknown and "which one" replies in both languages', () => {
    expect(A.onlyYourOwn('en').text).toBe('Sorry, I can only share your own numbers and your own leads.');
    expect(A.onlyYourOwn('ta').text).toContain('மன்னிக்கவும்');
    const unknown = A.cantAnswer('ta', A.examples('ta', false));
    expect(unknown.speech).toBe('இதற்கு இன்னும் என்னால் பதில் சொல்ல முடியாது.');
    expect(unknown.items).toHaveLength(5);
    expect(A.cantAnswer('en', A.examples('en', true)).text).toBe("I can't answer that yet. Try asking:");
    const which = A.whichPerson('en', 'kavya', [
      { name: 'Kavya R', ask: 'Calls by Kavya R today' },
      { name: 'Kavya S', ask: 'Calls by Kavya S today' },
    ]);
    expect(which.text).toBe('I know more than one "kavya". Which one?');
    expect(which.items?.map((i) => i.title)).toEqual(['Calls by Kavya R today', 'Calls by Kavya S today']);
  });
});

describe('Tamil: one of something is singular', () => {
  it('turns "1 … லீட்கள் உள்ளன" into the singular, and leaves other numbers alone', () => {
    expect(tamilSingular('இந்த மாதம் Tara அவர்களுக்கு 1 புதிய லீட்கள் வந்துள்ளன.')).toBe('இந்த மாதம் Tara அவர்களுக்கு 1 புதிய லீட் வந்துள்ளது.');
    expect(tamilSingular('உங்களுக்கு 1 நிலுவையில் உள்ள ஃபாலோ-அப்கள் உள்ளன.')).toBe('உங்களுக்கு 1 நிலுவையில் உள்ள ஃபாலோ-அப் உள்ளது.');
    expect(tamilSingular('இன்று நீங்கள் 1 கால்கள் செய்துள்ளீர்கள்.')).toBe('இன்று நீங்கள் 1 கால் செய்துள்ளீர்கள்.');
    expect(tamilSingular('உங்களுக்கு 11 லீட்கள் உள்ளன.')).toBe('உங்களுக்கு 11 லீட்கள் உள்ளன.');
    expect(tamilSingular('1,21 லீட்கள்')).toBe('1,21 லீட்கள்');
    expect(tamilSingular('2 கால்கள் · 1 கனெக்ட்')).toBe('2 கால்கள் · 1 கனெக்ட்');
  });
});
