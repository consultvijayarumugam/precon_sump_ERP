// How people actually ask: English, formal Tamil, spoken Tamil and Tanglish, including the
// questions the live assistant refused (logged for admin review). The team, statuses,
// construction stages and cities mirror the live CRM, so the fuzzy matching is tested on the
// names it really meets.
import * as A from './assistant-answers.js';
import { describe as say, parseQuestion, phrasingKey, type Intent, type Vocabulary } from './assistant-intents.js';

const NOW = new Date('2026-12-04T20:00:00Z'); // Sat 5 Dec 2026 India time
const p = (id: string, fullName: string, role: string) => ({ id, fullName, role: { key: role } });
const VOCAB: Vocabulary = {
  team: [
    p('u-kannan', 'Kannan', 'sales'),
    p('u-kesavan', 'Kesavan', 'sales'),
    p('u-manju', 'Manju', 'telecaller'),
    p('u-prasath', 'Prasath', 'sales'),
    p('u-admin', 'Precon Admin', 'admin'),
    p('u-ruth', 'Ruth', 'telecaller'),
    p('u-sujay', 'Sujay', 'sales'),
    p('u-tamil', 'Tamil', 'admin'),
  ],
  stages: [
    ['New', 'NEW'],
    ['Interested', 'CONTACTED'],
    ['Prospective', 'QUALIFIED'],
    ['Price High', 'CONTACTED'],
    ['Details Shared', 'CONTACTED'],
    ['Quote Shared', 'QUOTED'],
    ['Follow Up', 'CONTACTED'],
    ['RNR', 'CONTACTED'],
    ['Won', 'WON'],
    ['Lost', 'LOST'],
  ].map(([name, phase]) => ({ id: `st-${name.toLowerCase().replace(/\s+/g, '-')}`, name, phase })),
  construction: ['Planning', 'Foundation', 'Plinth Beam', 'Basement', 'Roof', 'Finishing', 'Old House'].map((name) => ({ id: `cs-${name.toLowerCase().replace(/\s+/g, '-')}`, name })),
  cities: ['Coimbatore', 'Salem', 'Chennai', 'Chengalpattu', 'Tiruchi', 'Trichy', 'Hosur', 'Avadi', 'Madurai', 'Erode', 'Tiruppur'],
};
const read = (text: string, lang: 'en' | 'ta' = 'en') => parseQuestion(text, lang, VOCAB, NOW);

interface Want {
  intent: Intent;
  person?: string;
  period?: string;
  stage?: string;
  construction?: string;
  city?: string;
  source?: string;
  product?: string;
  size?: number;
  metric?: 'calls' | 'connected' | 'talk';
  self?: boolean;
  breakdown?: string;
}

function check(text: string, want: Want) {
  const q = read(text);
  const got = {
    decision: q.decision,
    intent: q.intent,
    ...(want.person !== undefined ? { person: q.people[0]?.id } : {}),
    ...(want.period !== undefined ? { period: q.period?.kind } : {}),
    ...(want.stage !== undefined ? { stage: q.filters.stages.map((s) => s.name).join('|') } : {}),
    ...(want.construction !== undefined ? { construction: q.filters.construction.map((s) => s.name).join('|') } : {}),
    ...(want.city !== undefined ? { city: q.filters.cities.join('|') } : {}),
    ...(want.source !== undefined ? { source: q.filters.sources.join('|') } : {}),
    ...(want.product !== undefined ? { product: q.filters.product } : {}),
    ...(want.size !== undefined ? { size: q.filters.sizes[0] } : {}),
    ...(want.metric !== undefined ? { metric: q.metric } : {}),
    ...(want.self !== undefined ? { self: q.self } : {}),
    ...(want.breakdown !== undefined ? { breakdown: q.breakdown } : {}),
  };
  const { intent, ...rest } = want;
  expect({ text, ...got }).toEqual({ text, decision: 'answer', intent, ...rest });
}

describe('questions the live assistant refused', () => {
  it('"Prasath, how many leads did he go and see today" is site visits by Prasath today', () => {
    check('பிரசாந்த் இன்னைக்கு எவ்ளோ லீடர் போய் பார்த்து இருக்காரு', { intent: 'site_visits', person: 'u-prasath', period: 'today' });
  });
  it('"how many leads came today" (heard as லீடர், with a stray word) is new leads today', () => {
    check('இன்னைக்கு எவ்ளோ லீடர் வந்தது', { intent: 'leads_created', period: 'today' });
    check('இன்னைக்கு எவ்ளோ லீடர் வந்தது பிடிக்கும்', { intent: 'leads_created', period: 'today' });
  });
  it('"hello" is a greeting', () => {
    expect(read('ஹலோ').decision).toBe('greeting');
  });
});

// [question, what it means]
const PHRASINGS: [string, Want][] = [
  // --- English ---
  ['how many leads today', { intent: 'leads_created', period: 'today' }],
  ['new leads yesterday', { intent: 'leads_created', period: 'yesterday' }],
  ['how many enquiries came in this week', { intent: 'leads_created', period: 'this_week' }],
  ['leads this month by source', { intent: 'leads_created', period: 'this_month', breakdown: 'source' }],
  ['where did the leads come from today', { intent: 'leads_created', breakdown: 'source' }],
  ['leads by telecaller this week', { intent: 'leads_created', breakdown: 'telecaller' }],
  ['how many leads did Manju get today', { intent: 'leads_created', person: 'u-manju' }],
  ['interested leads', { intent: 'leads', stage: 'Interested' }],
  ['how many leads are in quote shared', { intent: 'leads', stage: 'Quote Shared' }],
  ['quote shared leads in Coimbatore', { intent: 'leads', stage: 'Quote Shared', city: 'Coimbatore' }],
  ['RNR leads this week', { intent: 'leads', stage: 'RNR', period: 'this_week' }],
  ['price high leads', { intent: 'leads', stage: 'Price High' }],
  ['prospective leads of Kannan', { intent: 'leads', stage: 'Prospective', person: 'u-kannan' }],
  ['leads with status follow up', { intent: 'leads', stage: 'Follow Up' }],
  ['leads in salem', { intent: 'leads', city: 'Salem' }],
  ['how many leads from chennai this month', { intent: 'leads', city: 'Chennai', period: 'this_month' }],
  ['facebook leads today', { intent: 'leads', source: 'META', period: 'today' }],
  ['whatsapp leads this week', { intent: 'leads', source: 'WHATSAPP' }],
  ['website enquiries this month', { intent: 'leads', source: 'WEBSITE' }],
  ['referral leads', { intent: 'leads', source: 'REFERRAL' }],
  ['microbes leads', { intent: 'leads', product: 'MICROBES' }],
  ['5000 litre sump leads', { intent: 'leads', product: 'SUMP', size: 5000 }],
  ['how many leads want 10000 litres', { intent: 'leads', size: 10000 }],
  ['leads at foundation stage', { intent: 'leads', construction: 'Foundation' }],
  ['roof stage leads in trichy', { intent: 'leads', construction: 'Roof', city: 'Tiruchi|Trichy' }],
  ['plinth beam leads', { intent: 'leads', construction: 'Plinth Beam' }],
  ['leads by status', { intent: 'leads_by_status' }],
  ['my leads by status', { intent: 'leads_by_status', self: true }],
  ['pipeline status of Sujay', { intent: 'leads_by_status', person: 'u-sujay' }],
  ['leads by construction stage', { intent: 'leads_by_construction' }],
  ['how many calls did I make today', { intent: 'calls', self: true, metric: 'calls' }],
  ['calls by Ruth yesterday', { intent: 'calls', person: 'u-ruth', period: 'yesterday' }],
  ['talk time today', { intent: 'calls', metric: 'talk' }],
  ['how long did Manju talk this week', { intent: 'calls', person: 'u-manju', metric: 'talk' }],
  ['connected calls today', { intent: 'calls', metric: 'connected' }],
  ['calls to quote shared leads today', { intent: 'calls', stage: 'Quote Shared' }],
  ['follow ups today', { intent: 'followups_due', period: 'today' }],
  ['my follow-ups this week', { intent: 'followups_due', self: true }],
  ['overdue follow ups', { intent: 'followups_overdue' }],
  ['pending followups of Kesavan', { intent: 'followups_overdue', person: 'u-kesavan' }],
  ['missed follow ups', { intent: 'followups_overdue' }],
  ['follow ups in coimbatore today', { intent: 'followups_due', city: 'Coimbatore' }],
  ['site visits today', { intent: 'site_visits', period: 'today' }],
  ['how many sites did Prasath visit this week', { intent: 'site_visits', person: 'u-prasath', period: 'this_week' }],
  ['site visits by salesperson this month', { intent: 'site_visits', breakdown: 'person' }],
  ['where did Kannan go today', { intent: 'site_visits', person: 'u-kannan' }],
  ['how many customers did Sujay meet yesterday', { intent: 'site_visits', person: 'u-sujay', period: 'yesterday' }],
  ['won leads this month', { intent: 'won', period: 'this_month' }],
  ['revenue this month', { intent: 'won' }],
  ['how many deals did Kesavan close', { intent: 'won', person: 'u-kesavan' }],
  ['leads handed over to sales today', { intent: 'handed_over' }],
  ['how many leads did Ruth pass to sales this week', { intent: 'handed_over', person: 'u-ruth' }],
  ['sales summary', { intent: 'sales_summary' }],
  ['sales summary of Prasath', { intent: 'sales_summary', person: 'u-prasath' }],
  ['leads not called yet', { intent: 'not_called' }],
  ['which leads have not been called', { intent: 'not_called' }],
  ['calls not updated', { intent: 'calls_not_updated' }],
  ['who is top today', { intent: 'top' }],
  ['who made the most calls this week', { intent: 'top' }],
  ['top performer this month', { intent: 'top' }],
  ['details of 98765 43210', { intent: 'lead_lookup' }],
  // --- Formal Tamil ---
  ['இன்று எத்தனை லீட்கள் வந்தன', { intent: 'leads_created', period: 'today' }],
  ['நேற்று எத்தனை புதிய லீட்கள்', { intent: 'leads_created', period: 'yesterday' }],
  ['இந்த மாதம் லீட்கள் சோர்ஸ் வாரியாக', { intent: 'leads_created', breakdown: 'source', period: 'this_month' }],
  ['இன்று நான் எத்தனை கால்கள் செய்தேன்', { intent: 'calls', self: true }],
  ['இன்று கால்களில் யார் டாப்', { intent: 'top' }],
  ['நிலுவையில் உள்ள ஃபாலோ-அப்கள்', { intent: 'followups_overdue' }],
  ['இன்று என் ஃபாலோ-அப்கள்', { intent: 'followups_due', self: true }],
  ['இந்த வாரம் சைட் விசிட் எத்தனை', { intent: 'site_visits', period: 'this_week' }],
  ['இந்த மாதம் எத்தனை லீட்கள் வென்றோம்', { intent: 'won', period: 'this_month' }],
  ['என் லீட்கள் ஸ்டேட்டஸ் வாரியாக', { intent: 'leads_by_status', self: true }],
  ['கட்டுமான நிலை வாரியாக லீட்கள்', { intent: 'leads_by_construction' }],
  ['இன்னும் கால் செய்யாத லீட்கள்', { intent: 'not_called' }],
  ['அப்டேட் செய்யாத கால்கள்', { intent: 'calls_not_updated' }],
  ['இன்று என் பேசிய நேரம்', { intent: 'calls', metric: 'talk', self: true }],
  ['சேல்ஸ் சுருக்கம்', { intent: 'sales_summary' }],
  ['கோயம்புத்தூர் லீட்கள்', { intent: 'leads', city: 'Coimbatore' }],
  ['சேலம் லீட்கள் இந்த மாதம்', { intent: 'leads', city: 'Salem', period: 'this_month' }],
  ['ஃபேஸ்புக் லீட்கள் இன்று', { intent: 'leads', source: 'META' }],
  ['வாட்ஸ்அப் லீட்கள்', { intent: 'leads', source: 'WHATSAPP' }],
  ['மைக்ரோப்ஸ் லீட்கள்', { intent: 'leads', product: 'MICROBES' }],
  ['5000 லிட்டர் சம்ப் லீட்கள்', { intent: 'leads', size: 5000 }],
  ['கேசவன் இந்த வாரம் எத்தனை சைட் விசிட்', { intent: 'site_visits', person: 'u-kesavan', period: 'this_week' }],
  ['மஞ்சு இன்று எத்தனை கால்கள்', { intent: 'calls', person: 'u-manju', period: 'today' }],
  ['சுஜய் இந்த மாதம் வென்ற லீட்கள்', { intent: 'won', person: 'u-sujay' }],
  ['ரூத் சேல்ஸுக்கு ஒப்படைத்த லீட்கள்', { intent: 'handed_over', person: 'u-ruth' }],
  // --- Spoken Tamil ---
  ['இன்னைக்கு எத்தனை லீட் வந்துச்சு', { intent: 'leads_created', period: 'today' }],
  ['இன்னிக்கு எவ்ளோ லீட்ஸ் வந்திருக்கு', { intent: 'leads_created', period: 'today' }],
  ['நேத்து எவ்ளோ லீடு வந்துச்சு', { intent: 'leads_created', period: 'yesterday' }],
  ['இந்த வாரம் எவ்ளோ லீட் வந்துருக்கு', { intent: 'leads_created', period: 'this_week' }],
  ['இந்த மாசம் எவ்ளோ லீட்', { intent: 'leads_created', period: 'this_month' }],
  ['இன்னைக்கு நான் எத்தனை கால் பண்ணேன்', { intent: 'calls', self: true, period: 'today' }],
  ['மஞ்சு இன்னைக்கு எவ்ளோ கால் பண்ணாங்க', { intent: 'calls', person: 'u-manju' }],
  ['ரூத் இன்னைக்கு எவ்ளோ நேரம் பேசினாங்க', { intent: 'calls', person: 'u-ruth', metric: 'talk' }],
  ['இன்னைக்கு என் ஃபாலோ அப் என்ன', { intent: 'followups_due', self: true }],
  ['ஃபாலோ அப் பண்ணாத லீட்ஸ்', { intent: 'followups_overdue' }],
  ['கண்ணன் இன்னைக்கு எங்க போனாரு', { intent: 'site_visits', person: 'u-kannan' }],
  ['கேசவன் நேத்து எத்தனை சைட் போனாரு', { intent: 'site_visits', person: 'u-kesavan', period: 'yesterday' }],
  ['பிரசாந்த் இந்த வாரம் எவ்ளோ விசிட் பண்ணாரு', { intent: 'site_visits', person: 'u-prasath', period: 'this_week' }],
  ['சுஜய் எவ்ளோ கஸ்டமர பாத்தாரு இன்னைக்கு', { intent: 'site_visits', person: 'u-sujay' }],
  ['இந்த மாசம் எத்தனை லீட் க்ளோஸ் ஆச்சு', { intent: 'won' }],
  ['கோட் ஷேர் பண்ண லீட்ஸ்', { intent: 'leads', stage: 'Quote Shared' }],
  ['இன்ட்ரஸ்டட் லீட்ஸ் எத்தனை', { intent: 'leads', stage: 'Interested' }],
  ['ஆர்என்ஆர் லீட்ஸ்', { intent: 'leads', stage: 'RNR' }],
  ['கோயமுத்தூர்ல எவ்ளோ லீட் இருக்கு', { intent: 'leads', city: 'Coimbatore' }],
  ['சென்னை லீட்ஸ் இந்த மாசம்', { intent: 'leads', city: 'Chennai' }],
  ['திருச்சி லீட்ஸ்', { intent: 'leads', city: 'Tiruchi|Trichy' }],
  ['ஃபவுண்டேஷன் ஸ்டேஜ் லீட்ஸ்', { intent: 'leads', construction: 'Foundation' }],
  ['இன்னும் கால் பண்ணாத லீட்ஸ்', { intent: 'not_called' }],
  ['அப்டேட் பண்ணாத கால்ஸ்', { intent: 'calls_not_updated' }],
  ['இன்னைக்கு யாரு டாப்', { intent: 'top' }],
  ['இன்னைக்கு யாரு அதிகமா கால் பண்ணாங்க', { intent: 'top' }],
  ['மஞ்சு இந்த வாரம் சேல்ஸ்க்கு எத்தனை லீட் குடுத்தாங்க', { intent: 'handed_over', person: 'u-manju' }],
  ['என் லீட்ஸ் ஸ்டேட்டஸ் என்ன', { intent: 'leads_by_status', self: true }],
  // --- Tanglish ---
  ['innaiku evlo lead vandhuchu', { intent: 'leads_created', period: 'today' }],
  ['innaikku ethana leads vanthuchu', { intent: 'leads_created', period: 'today' }],
  ['nethu evlo lead vandhuchu', { intent: 'leads_created', period: 'yesterday' }],
  ['intha vaaram evlo lead', { intent: 'leads_created', period: 'this_week' }],
  ['intha maasam evlo lead vanthuruku', { intent: 'leads_created', period: 'this_month' }],
  ['innaiku naan evlo call panninen', { intent: 'calls', self: true }],
  ['manju innaiku evlo call pannanga', { intent: 'calls', person: 'u-manju' }],
  ['ruth evlo neram pesunanga innaiku', { intent: 'calls', person: 'u-ruth', metric: 'talk' }],
  ['prasath innaiku evlo site visit pannaru', { intent: 'site_visits', person: 'u-prasath', period: 'today' }],
  ['prasanth innaiku evlo lead poi paathaaru', { intent: 'site_visits', person: 'u-prasath' }],
  ['kannan enga ponaaru innaiku', { intent: 'site_visits', person: 'u-kannan' }],
  ['innaiku follow up enna', { intent: 'followups_due' }],
  ['pending follow up evlo', { intent: 'followups_overdue' }],
  ['quote share panna leads', { intent: 'leads', stage: 'Quote Shared' }],
  ['coimbatore la evlo lead', { intent: 'leads', city: 'Coimbatore' }],
  ['facebook la evlo lead vandhuchu innaiku', { intent: 'leads', source: 'META' }],
  ['intha maasam evlo close aachu', { intent: 'won' }],
  ['innaiku yaaru top', { intent: 'top' }],
  ['innum call pannatha leads', { intent: 'not_called' }],
  ['update pannatha calls', { intent: 'calls_not_updated' }],
  ['en leads status enna', { intent: 'leads_by_status', self: true }],
  ['ruth sales ku evlo lead kuduthanga', { intent: 'handed_over', person: 'u-ruth' }],
  ['microbes lead evlo', { intent: 'leads', product: 'MICROBES' }],
];

describe(`${PHRASINGS.length} phrasings across English, Tamil, spoken Tamil and Tanglish`, () => {
  it.each(PHRASINGS)('%s', (text, want) => check(text, want));
});

describe('greetings, thanks and help', () => {
  it.each([
    ['hello', 'greeting'],
    ['hi precon', 'greeting'],
    ['good morning', 'greeting'],
    ['வணக்கம்', 'greeting'],
    ['vanakkam', 'greeting'],
    ['thank you', 'thanks'],
    ['நன்றி', 'thanks'],
    ['what can I ask', 'help'],
    ['என்ன கேட்கலாம்', 'help'],
    ['enna kekkalam', 'help'],
    ['help', 'help'],
  ])('%s -> %s', (text, decision) => expect(read(text).decision).toBe(decision));

  it('a greeting with a real question answers the question', () => {
    expect(read('hello, how many leads today').decision).toBe('answer');
    expect(read('vanakkam innaiku evlo lead').intent).toBe('leads_created');
  });
});

describe('when unsure: "Did you mean", not a refusal', () => {
  it('a person and a day with nothing asked offers what is usually asked about them', () => {
    const q = read('Prasath today');
    expect(q.decision).toBe('choices');
    expect(q.candidates.map((c) => c.intent)).toEqual(['site_visits', 'sales_summary', 'calls']);
    expect(q.candidates.map((c) => say(q, c, 'en'))).toEqual(['Site visits by Prasath today', 'Sales summary by Prasath today', 'Calls by Prasath today']);
    const ta = read('ரூத் இன்னைக்கு');
    expect(ta.decision).toBe('choices');
    expect(ta.candidates[0].intent).toBe('calls');
    expect(say(ta, ta.candidates[0], 'ta')).toBe('இன்று Ruth கால்கள்');
  });

  it('refuses only when nothing is close (an unknown word is at most tried as a lead name)', () => {
    expect(read('what is the weather in chennai').decision).toBe('unknown');
    expect(read('').decision).toBe('unknown');
    // No subject at all: only a lead-name lookup, which the service answers as unknown when no lead has that name.
    expect(read('tell me a joke')).toMatchObject({ intent: 'lead_lookup', lookupGuess: true });
  });

  it('a lone unknown word is tried as a lead name', () => {
    const q = read('ramesh kumar');
    expect(q).toMatchObject({ decision: 'answer', intent: 'lead_lookup', lookupGuess: true, leadWords: ['ramesh', 'kumar'] });
  });

  it('"tamil" is the language, not the admin called Tamil', () => {
    expect(read('tamil la sollu innaiku evlo lead').people).toEqual([]);
  });

  it('a city on its own is not enough to answer', () => {
    expect(read('chennai').decision).not.toBe('answer');
  });
});

describe('meanings said back are read the same way again', () => {
  const samples = [
    'பிரசாந்த் இன்னைக்கு எவ்ளோ லீடர் போய் பார்த்து இருக்காரு',
    'quote shared leads in Coimbatore this week',
    'facebook leads today',
    '5000 litre sump leads',
    'how many calls did I make today',
    'talk time of Manju yesterday',
    'overdue follow ups of Kesavan',
    'leads this month by source',
    'site visits by salesperson this month',
    'won leads this month',
    'leads handed over to sales today',
    'leads not called yet',
    'who made the most calls this week',
    'roof stage leads in trichy',
    'இந்த மாதம் லீட்கள் சோர்ஸ் வாரியாக',
    'என் லீட்கள் ஸ்டேட்டஸ் வாரியாக',
  ];
  it.each(samples)('%s', (text) => {
    const q = read(text);
    expect(q.decision).toBe('answer');
    for (const lang of ['en', 'ta'] as const) {
      const said = say(q, q.candidates[0], lang);
      const again = read(said, lang);
      expect({ said, decision: again.decision, intent: again.intent, person: again.people[0]?.id, period: again.period?.kind, filters: again.filters }).toEqual({
        said,
        decision: 'answer',
        intent: q.intent,
        person: q.people[0]?.id,
        period: q.period?.kind,
        filters: q.filters,
      });
    }
  });

  it('every example and help question shown to users is understood', () => {
    for (const lang of ['en', 'ta'] as const) {
      for (const role of ['admin', 'sales', 'telecaller'] as const) {
        for (const text of A.helpExamples(lang, role)) expect({ text, decision: read(text, lang).decision }).toEqual({ text, decision: 'answer' });
      }
    }
  });
});

describe('taught phrasings', () => {
  it('the same words in any order share a key', () => {
    expect(phrasingKey('Prasath today visits?')).toBe(phrasingKey('visits  today prasath'));
    expect(phrasingKey('Prasath today')).not.toBe(phrasingKey('Prasath yesterday'));
  });
});
