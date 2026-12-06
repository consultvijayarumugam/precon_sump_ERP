// The assistant's vocabulary: every way people say the same thing, mapped to one word.
// Spoken Tamil ("இன்னைக்கு", "எவ்ளோ"), English written in Tamil script ("லீடு", "கால்"),
// Tanglish ("vandhuchu"), speech-recognition slips ("லீடர்" for lead) and English all become
// the same canonical token, so the question engine only has to understand one language.
// Fixed lists, no learning, no AI. Pure, so it's unit tested.

/**
 * Multi-word phrases, replaced before the question is split into words (order matters:
 * longer first). The right side is one or more canonical tokens.
 */
export const PHRASES: [RegExp, string][] = [
  // Greetings and help (before "how are" etc. are taken apart).
  [/(?<![\p{L}\p{M}])(?:good\s+(?:morning|afternoon|evening|night)|காலை\s+வணக்கம்|மாலை\s+வணக்கம்)(?![\p{L}\p{M}])/gu, ' greet '],
  [/(?<![\p{L}\p{M}])(?:how\s+are\s+you|how\s+r\s+u|எப்படி\s+இருக்கீங்க\S*|எப்படி\s+இருக்கிறீர்கள்\S*|eppadi\s+irukeenga|eppadi\s+irukinga|sapteengala)(?![\p{L}\p{M}])/gu, ' greet '],
  [/(?<![\p{L}\p{M}])(?:thank\s+you|thank\s+u|thanks\s+a\s+lot)(?![\p{L}\p{M}])/gu, ' thanks '],
  [
    /(?<![\p{L}\p{M}])(?:what\s+(?:can|should|do)\s+(?:i|we|you)\s+(?:ask|say|do|answer)|what\s+all\s+can\s+(?:i|you)\s+ask|what\s+can\s+you\s+tell|how\s+to\s+use(?:\s+you)?|என்ன\s+(?:கேட்க|கேக்க|கேட்)\S*|என்ன\s+(?:செய்ய|பண்ண)\s+முடியும்\S*|enna\s+(?:kekkalam|ketkalam|kekalam|kekanum)|enna\s+(?:panna|seiya)\s+mudiyum)(?![\p{L}\p{M}])/gu,
    ' helpme ',
  ],
  // Activities written as two words.
  [/(?<![\p{L}\p{M}])(?:ஃ?பாலோ\s*அப்\S*|ஃபாலோவ்\s*அப்\S*|follow\s*ups?|fallow\s*ups?|folow\s*ups?|followup\S*|call\s*backs?|கால்\s*பேக்\S*)(?![\p{L}\p{M}])/gu, ' followup '],
  [/(?<![\p{L}\p{M}])(?:site\s*visits?|field\s*visits?|சைட்\s*விசிட்\S*|சைட்\s*விஸிட்\S*|சைட்டு\s*விசிட்\S*)(?![\p{L}\p{M}])/gu, ' sitevisit '],
  // "போய் பார்த்து" = went and saw (a visit).
  [/(?<![\p{L}\p{M}])(?:போய்ப்?\s*(?:பார்த்|பாத்|பார்|சந்தித்|சந்திச்)\S*|poi\s*(?:paathu|parthu|pathu|paarthu|partha|paatha|pathanga|parthanga|paathaanga|meet)\S*)(?![\p{L}\p{M}])/gu, ' sitevisit '],
  [/(?<![\p{L}\p{M}])(?:talk\s*time|talking\s*time|time\s+spent|பேசிய\s+நேர\S*|பேசின\s+நேர\S*|பேசுன\s+நேர\S*|பேச்சு\s+நேர\S*|டாக்\s*டைம்\S*|pesuna\s+neram|pesina\s+neram|pesiya\s+neram)(?![\p{L}\p{M}])/gu, ' talktime '],
  [/(?<![\p{L}\p{M}])(?:hand(?:ed)?\s*over|handed\s+to\s+sales|given\s+to\s+sales|gave\s+to\s+sales|sent\s+to\s+sales|passed\s+to\s+sales|pass(?:ed)?\s+(?:on\s+)?to\s+sales|moved\s+to\s+sales|sales\s*ku|ஹேண்ட்\s*ஓவர்\S*)(?![\p{L}\p{M}])/gu, ' handover '],
  [/(?<![\p{L}\p{M}])(?:how\s+many|how\s+much|how\s+mny|no\s+of|number\s+of)(?![\p{L}\p{M}])/gu, ' howmany '],
  [/(?<![\p{L}\p{M}])(?:not\s+yet|yet\s+to|have\s+not|has\s+not|did\s+not|do\s+not|haven\s*t|didn\s*t)(?![\p{L}\p{M}])/gu, ' not '],
  [/(?<![\p{L}\p{M}])(?:status\s+of|details\s+of|tell\s+me\s+about|info\s+on|about\s+the\s+lead)(?![\p{L}\p{M}])/gu, ' lookup '],
  [/(?<![\p{L}\p{M}])(?:from\s+where|where\s+from|(?:come|came|comes|coming)\s+from|enga\s+irundhu|enga\s+irunthu|எங்க\s+இருந்து|எங்கே\s+இருந்து)(?![\p{L}\p{M}])/gu, ' source '],
  [/(?<![\p{L}\p{M}])(?:whats\s*app|what\s+s\s+app|watts\s*app)(?![\p{L}\p{M}])/gu, ' src_whatsapp '],
  [/(?<![\p{L}\p{M}])(?:walk\s*in)(?![\p{L}\p{M}])/gu, ' src_manual '],
  [/(?<![\p{L}\p{M}])(?:r\s*n\s*r|ring\s+no\s+response|no\s+response|not\s+reachable|not\s+picking|switched\s+off|switch\s+off|ஆர்\s*என்\s*ஆர்|ரிங்\s+ஆகுது\S*)(?![\p{L}\p{M}])/gu, ' rnr '],
  [/(?<![\p{L}\p{M}])(?:by|per|each)\s+(?:tele\s*callers?)(?![\p{L}\p{M}])/gu, ' personsplit telecaller '],
  [/(?<![\p{L}\p{M}])(?:by|per|each)\s+(?:salesperson|sales\s+person|executive)(?![\p{L}\p{M}])/gu, ' personsplit sales '],
  [/(?<![\p{L}\p{M}])(?:by|per|each)\s+person(?![\p{L}\p{M}])/gu, ' personsplit '],
  [/(?<![\p{L}\p{M}])(?:top|best)\s+performers?(?![\p{L}\p{M}])/gu, ' top '],
  [/(?<![\p{L}\p{M}])(?:tele\s+callers?|டெலி\s+காலர்\S*)(?![\p{L}\p{M}])/gu, ' telecaller '],
  [/(?<![\p{L}\p{M}])(?:sales\s+(?:person|persons|people|team|executive|executives|man|men))(?![\p{L}\p{M}])/gu, ' sales '],
  [/(?<![\p{L}\p{M}])(?:தொடர்பு\s+கொள்ளாத\S*|தொடர்பு\s+கொள்ளப்படாத\S*)(?![\p{L}\p{M}])/gu, ' call not '],
];

/**
 * One canonical token per meaning, and every way of saying it. An entry ending in "*" is a
 * stem: the word may carry a Tamil ending ("லீட்களை", "கால்கள்"). A canonical value with a
 * space adds two tokens ("அழைக்காத" = call + not).
 */
export const CANON: [string, string[]][] = [
  // --- What is asked about ---
  ['lead', ['lead', 'leads', 'leed', 'leeds', 'leadu', 'leadsu', 'leadkal', 'enquiry', 'enquiries', 'inquiry', 'inquiries', 'enquiri', 'லீட*', 'லீடு*', 'லீட்ஸ்*', 'என்கொயரி*', 'இன்கொயரி*', 'என்குயரி*', 'விசாரணை*']],
  ['created', ['new', 'created', 'came', 'come', 'coming', 'got', 'get', 'received', 'incoming', 'added', 'arrived', 'fresh', 'vandhuchu', 'vanthuchu', 'vandhathu', 'vanthathu', 'vandhu', 'vanthu', 'vandha', 'vantha', 'vandhurukku', 'vanthirukku', 'vandhirukku', 'vandhirukka', 'vandhuruku', 'vanduchu', 'pudhu', 'puthu', 'pudhiya', 'puthiya', 'புது*', 'புதிய*', 'வந்த*', 'வந்து*', 'வந்திருக்*', 'வந்துச்*', 'வந்துள்ள*', 'வந்தன*', 'கிடைச்ச*', 'கிடைத்த*', 'உருவாக்க*', 'நியூ']],
  ['call', ['call', 'calls', 'calling', 'called', 'dial', 'dials', 'dialled', 'dialed', 'kaal', 'caal', 'callu', 'callsu', 'கால்*', 'அழைப்ப*', 'அழைத்த*', 'அழைச்ச*', 'கூப்பிட்ட*', 'கூப்ட்ட*', 'டயல்*']],
  ['call not', ['uncalled', 'untouched', 'அழைக்காத*', 'அழைக்கப்படாத*', 'கூப்பிடாத*', 'கூப்டாத*']],
  ['connected', ['connected', 'connect', 'connects', 'answered', 'picked', 'pickup', 'attended', 'reached', 'edutha', 'eduthanga', 'eduthaanga', 'eduthaanga', 'கனெக்ட்*', 'கனக்ட்*', 'இணைந்த*', 'எடுத்த*', 'எடுத்தா*', 'பதிலளித்த*', 'பிக்கப்*']],
  ['talktime', ['talktime', 'talk', 'talking', 'talked', 'duration', 'minutes', 'mins', 'pesunathu', 'pesinathu', 'pesina', 'pesuna', 'pesunen', 'pesinen', 'neram', 'டாக்*', 'பேசின*', 'பேசிய*', 'பேசுன*', 'பேசுனே*', 'பேச்சு*', 'நிமிட*', 'நேரம்*']],
  ['followup', ['followup', 'followups', 'folloup', 'followp', 'callback', 'callbacks', 'reminder', 'reminders', 'ஃபாலோ*', 'பாலோ*', 'ஃபாலோவ்*', 'கால்பேக்*', 'நினைவூட்ட*', 'ரிமைண்டர்*']],
  ['overdue', ['overdue', 'pending', 'missed', 'late', 'delayed', 'backlog', 'ஓவர்டியூ*', 'ஓவர்*', 'பெண்டிங்*', 'நிலுவை*', 'தாமத*', 'தவறிய*', 'தவறவிட்ட*', 'மிஸ்*', 'விடுபட்ட*', 'தள்ளிப்போன*', 'பாக்கி*', 'லேட்*']],
  ['due', ['due', 'scheduled', 'planned', 'upcoming', 'shedule', 'schedule']],
  ['not', ['not', 'no', 'never', 'without', 'didnt', 'havent', 'hasnt', 'dont', 'doesnt', 'isnt', 'illa', 'illai', 'illaya', 'illama', 'pannala', 'pannatha', 'pannaatha', 'pannadha', 'pannaadha', 'seiyala', 'seiyatha', 'seyyala', 'seiyadha', 'aagala', 'aagatha', 'mudiyala', 'இல்ல*', 'பண்ணல*', 'பண்ணாத*', 'செய்யாத*', 'செய்யல*', 'செய்யப்படாத*', 'ஆகாத*', 'ஆகல*', 'எடுக்காத*', 'எடுக்கல*', 'போடாத*', 'முடியாத*', 'பண்ணப்படாத*']],
  ['update', ['update', 'updated', 'updates', 'updating', 'outcome', 'outcomes', 'அப்டேட்*', 'அப்டேட*', 'புதுப்பி*']],
  ['sitevisit', ['sitevisit', 'sitevisits', 'visit', 'visits', 'visited', 'visiting', 'vist', 'visitu', 'visitsu', 'விசிட்*', 'விஸிட்*', 'வருகை*']],
  ['site', ['site', 'sites', 'siteku', 'field', 'spot', 'சைட்*', 'ஸைட்*', 'தளம்*', 'தளத்*', 'ஸ்பாட்*']],
  ['go', ['go', 'went', 'gone', 'goes', 'poi', 'poyi', 'pona', 'ponaaru', 'ponaru', 'ponaanga', 'ponanga', 'ponaaanga', 'ponom', 'ponen', 'போய்*', 'போனா*', 'போனே*', 'போனோ*', 'போயிரு*']],
  ['saw', ['met', 'meet', 'meeting', 'meetings', 'saw', 'seen', 'paathu', 'parthu', 'paarthu', 'pathu', 'paathaaru', 'parthar', 'paathanga', 'பார்த்*', 'பாத்*', 'சந்தித்த*', 'சந்திச்ச*', 'மீட்*']],
  ['won', ['won', 'win', 'wins', 'winning', 'closed', 'close', 'converted', 'conversion', 'conversions', 'deal', 'deals', 'booked', 'booking', 'bookings', 'order', 'orders', 'sold', 'jeyichathu', 'jeichathu', 'jeyicha', 'jeicha', 'jeyichom', 'வென்ற*', 'வென்றோ*', 'வெற்றி*', 'வின்*', 'க்ளோஸ்*', 'குளோஸ்*', 'கன்வர்ட்*', 'டீல்*', 'ஆர்டர்*', 'புக்கிங்*', 'புக்*', 'ஜெயித்த*', 'ஜெயிச்ச*']],
  ['lost', ['lost', 'lose', 'dropped', 'rejected', 'cancelled', 'canceled', 'லாஸ்ட்*', 'இழந்த*', 'தோற்ற*', 'ரிஜெக்ட்*', 'கேன்சல்*']],
  ['revenue', ['revenue', 'amount', 'value', 'business', 'turnover', 'money', 'income', 'collection', 'ரெவின்யூ*', 'ரெவென்யூ*', 'வருவாய்*', 'வருமான*', 'தொகை*', 'பணம்*', 'டர்ன்ஓவர்*', 'வியாபார*', 'கலெக்ஷன்*', 'பிசினஸ்*']],
  ['handover', ['handover', 'handovers', 'handed', 'transferred', 'passed', 'qualified', 'qualify', 'qualification', 'ஹேண்ட்ஓவர்*', 'ஹேண்டோவர்*', 'ஹேண்ட்*', 'ஒப்படை*', 'குவாலிஃபை*', 'குவாலிபை*', 'குவாலிஃபைட்*']],
  ['handover sales', ['tosales', 'salesku', 'சேல்ஸுக்கு*', 'சேல்ஸ்க்கு*', 'சேல்ஸ்கு*']],
  ['sales', ['sales', 'salesperson', 'salespersons', 'salespeople', 'salesman', 'salesmen', 'executive', 'executives', 'சேல்ஸ்*', 'விற்பனையாளர்*', 'விற்பனை*']],
  ['telecaller', ['telecaller', 'telecallers', 'telecalling', 'caller', 'callers', 'டெலிகாலர்*', 'டெலி*', 'காலர்*']],
  ['summary', ['summary', 'summery', 'report', 'reports', 'performance', 'doing', 'overview', 'scorecard', 'progress', 'சுருக்க*', 'ரிப்போர்ட்*', 'செயல்திறன்*', 'பெர்ஃபார்மன்ஸ்*', 'பர்ஃபார்மன்ஸ்*', 'பெர்பார்மன்ஸ்*', 'நிலவரம்*', 'முன்னேற்ற*']],
  ['top', ['top', 'best', 'highest', 'most', 'maximum', 'max', 'leading', 'topper', 'champion', 'performer', 'performers', 'jasthi', 'adhigama', 'athigama', 'athigam', 'adhigam', 'டாப்*', 'முதலிட*', 'அதிக*', 'சிறந்த*', 'முன்னணி*', 'ஜாஸ்தி*']],
  ['lookup', ['lookup', 'details', 'detail', 'about', 'find', 'search', 'info', 'information', 'customer', 'phone', 'mobile', 'contact', 'pathi', 'patthi', 'vivaram', 'பற்றி*', 'விவர*', 'டீடெயில்*', 'தேடு*', 'கஸ்டமர்*', 'வாடிக்கையாளர்*', 'நம்பர்*', 'போன்*', 'மொபைல்*']],
  // --- Whose ---
  ['self', ['my', 'me', 'i', 'mine', 'myself', 'im', 'ive', 'en', 'enoda', 'ennoda', 'ennudaiya', 'naan', 'enaku', 'enakku', 'எனக்கு*', 'என்', 'எனது', 'என்னுடைய', 'என்னோட*', 'நான்', 'நான்தான்', 'நா']],
  ['team', ['team', 'teams', 'everyone', 'everybody', 'company', 'office', 'ellarum', 'ellaarum', 'ellorum', 'டீம்*', 'எல்லாரு*', 'எல்லோரு*', 'அனைவர*', 'நிறுவன*', 'கம்பெனி*']],
  // --- How it is asked ---
  ['howmany', ['howmany', 'count', 'ethana', 'ethanai', 'evlo', 'evvalavu', 'yethana', 'evvalo', 'ewlo', 'evalo', 'எத்தனை*', 'எவ்வளவு*', 'எவ்ளோ*', 'எவ்ளவு*', 'எவ்வளோ*', 'எண்ணிக்கை*', 'எத்தன*']],
  ['list', ['list', 'show', 'which', 'names', 'who', 'whom', 'display', 'entha', 'yaar', 'yaaru', 'yaarellam', 'லிஸ்ட்*', 'பட்டியல்*', 'காட்டு*', 'யார்*', 'யாரு*', 'எந்த*', 'எவை*', 'பேர்*', 'பெயர்*']],
  // --- Not a question ---
  ['greet', ['greet', 'hello', 'hi', 'hii', 'hai', 'hey', 'helo', 'hallo', 'vanakkam', 'vanakam', 'namaste', 'namaskaram', 'ஹலோ*', 'ஹாய்*', 'வணக்கம்*', 'ஹே', 'நமஸ்காரம்*']],
  ['thanks', ['thanks', 'thank', 'thx', 'thanku', 'thankyou', 'tq', 'ty', 'nandri', 'nanri', 'super', 'great', 'நன்றி*', 'தேங்க்ஸ்*', 'தேங்க்யூ*', 'தேங்க்*', 'சூப்பர்*']],
  ['helpme', ['helpme', 'help', 'examples', 'example', 'commands', 'உதவி*', 'ஹெல்ப்*']],
  ['bye', ['bye', 'goodbye', 'byee', 'tata', 'பை', 'பைபை']],
  // --- Splits ---
  ['status', ['status', 'statuses', 'stage', 'stages', 'pipeline', 'nilai', 'nilamai', 'ஸ்டேட்டஸ்*', 'ஸ்டேடஸ்*', 'ஸ்டேட்ஸ்*', 'நிலை*', 'ஸ்டேஜ்*', 'பைப்லைன்*']],
  ['construction', ['construction', 'building', 'kattumanam', 'kattumana', 'kattidam', 'kattida', 'கட்டுமான*', 'கட்டிட*', 'கட்டட*', 'கன்ஸ்ட்ரக்ஷன்*', 'கன்ஸ்ட்ரக்சன்*']],
  ['source', ['source', 'sources', 'channel', 'channels', 'medium', 'சோர்ஸ்*', 'மூலம்*', 'எங்கிருந்து*']],
  ['personsplit', ['personsplit', 'wise', 'each', 'per', 'ovvoru', 'ovvorutharum', 'ovvoruthar', 'ஒவ்வொரு*', 'வாரியாக*', 'வாரியா*', 'வாரி']],
  // --- Lead sources (values) ---
  ['src_meta', ['meta', 'facebook', 'fb', 'insta', 'instagram', 'ad', 'ads', 'ஃபேஸ்புக்*', 'பேஸ்புக்*', 'பேஸ்புக*', 'மெட்டா*', 'இன்ஸ்டா*', 'இன்ஸ்டாகிராம்*']],
  ['src_whatsapp', ['whatsapp', 'whatsap', 'watsapp', 'watsap', 'wa', 'வாட்ஸ்அப்*', 'வாட்சப்*', 'வாட்ஸ்ஆப்*', 'வாட்ஸப்*', 'வாட்ஸ்*']],
  ['src_website', ['website', 'web', 'online', 'google', 'வெப்சைட்*', 'வெப்*', 'இணையதள*', 'ஆன்லைன்*', 'கூகுள்*']],
  ['src_referral', ['referral', 'reference', 'referred', 'refer', 'ரெஃபரல்*', 'ரெபரல்*', 'ரெஃபரன்ஸ்*', 'ரெபரன்ஸ்*', 'பரிந்துரை*']],
  ['src_manual', ['manual', 'manually', 'walkin', 'மேனுவல்*']],
  ['src_api', ['api']],
  // --- Product and size (values) ---
  ['sump', ['sump', 'sumps', 'samp', 'tank', 'tanks', 'சம்ப்*', 'டேங்க்*', 'தொட்டி*']],
  ['microbes', ['microbes', 'microbe', 'microbial', 'micro', 'bacteria', 'மைக்ரோப்*', 'மைக்ரோ*', 'பாக்டீரியா*']],
  ['litre', ['litre', 'litres', 'liter', 'liters', 'ltr', 'ltrs', 'lit', 'l', 'லிட்டர்*', 'லி']],
  ['3000', ['மூவாயிரம்*', 'மூணாயிரம்*', '3k']],
  ['4000', ['நாலாயிரம்*', 'நான்காயிரம்*', '4k']],
  ['5000', ['ஐயாயிரம்*', 'அஞ்சாயிரம்*', 'ஐந்தாயிரம்*', '5k']],
  ['6000', ['ஆறாயிரம்*', '6k']],
  ['8000', ['எட்டாயிரம்*', '8k']],
  ['10000', ['பத்தாயிரம்*', '10k']],
  ['12000', ['பன்னிரண்டாயிரம்*', 'பன்னெண்டாயிரம்*', '12k']],
  ['15000', ['பதினைந்தாயிரம்*', 'பதினஞ்சாயிரம்*', '15k']],
  ['20000', ['இருபதாயிரம்*', 'இருவதாயிரம்*', '20k']],
  // --- Words in status and construction-stage names (matched against the live names) ---
  ['interested', ['interested', 'interest', 'intrested', 'intersted', 'இன்ட்ரஸ்ட்*', 'இண்டரஸ்ட்*', 'இன்டரஸ்ட்*', 'இன்ட்ரெஸ்ட்*', 'இன்ட்ரெஸ்டட்*', 'இன்ட்ரஸ்ட*', 'இண்ட்ரஸ்ட*', 'இன்டரஸ்ட*', 'ஆர்வ*']],
  ['prospective', ['prospective', 'prospect', 'prospects', 'ப்ராஸ்பெக்ட்*', 'பிராஸ்பெக்ட்*', 'ப்ரோஸ்பெக்ட்*', 'ப்ராஸ்பெக்டிவ்*']],
  ['price', ['price', 'rate', 'cost', 'costly', 'expensive', 'விலை*', 'ப்ரைஸ்*', 'பிரைஸ்*', 'ரேட்*', 'காஸ்ட்*']],
  ['high', ['high', 'ஹை']],
  ['shared', ['shared', 'share', 'sent', 'send', 'given', 'gave', 'anuppunathu', 'anupiyachu', 'anupunom', 'ஷேர்*', 'அனுப்பி*', 'அனுப்பு*', 'அனுப்பின*', 'கொடுத்த*', 'குடுத்த*']],
  ['quote', ['quote', 'quotes', 'quotation', 'quotations', 'கோட்*', 'கொட்டேஷன்*', 'கோட்டேஷன்*', 'கொட்டேசன்*', 'குவோட்*', 'கொட்டேஷ*']],
  ['rnr', ['rnr', 'ஆர்என்ஆர்*']],
  ['planning', ['planning', 'plan', 'பிளானிங்*', 'ப்ளானிங்*', 'திட்ட*']],
  ['foundation', ['foundation', 'ஃபவுண்டேஷன்*', 'பவுண்டேஷன்*', 'ஃபவுண்டேசன்*', 'அஸ்திவார*', 'அடித்தள*']],
  ['plinth', ['plinth', 'பிளிந்த்*', 'ப்ளின்த்*', 'பிளின்த்*', 'ப்ளிந்த்*']],
  ['beam', ['beam', 'பீம்*']],
  ['basement', ['basement', 'பேஸ்மெண்ட்*', 'பேஸ்மென்ட்*']],
  ['roof', ['roof', 'roofing', 'slab', 'ரூஃப்*', 'ரூப்*', 'கூரை*', 'மேல்தள*', 'ஸ்லாப்*']],
  ['finishing', ['finishing', 'finish', 'ஃபினிஷிங்*', 'பினிஷிங்*']],
  ['old', ['old', 'பழைய*', 'பழசு*']],
  ['house', ['house', 'home', 'வீடு*', 'வீட்*', 'ஹவுஸ்*']],
];

/** Words that never carry meaning or a name (question words, verbs, politeness, particles). */
export const FILLER: string[] = [
  'what', 'whats', 'is', 'are', 'was', 'were', 'be', 'been', 'the', 'a', 'an', 'of', 'for', 'in', 'on', 'at', 'to', 'by', 'with', 'from', 'did', 'does', 'do', 'done', 'has', 'have', 'had',
  'tell', 'give', 'please', 'pls', 'plz', 'kindly', 'can', 'could', 'would', 'will', 'you', 'u', 'number', 'numbers', 'any', 'there', 'so', 'far', 'and', 'or', 'it', 'this', 'that', 'these',
  'those', 'up', 'out', 'make', 'made', 'making', 'let', 'know', 'see', 'check', 'still', 'yet', 'now', 'us', 'we', 'our', 'they', 'their', 'he', 'she', 'his', 'her', 'them', 'him', 'okay', 'ok',
  'precon', 'sir', 'madam', 'mam', 'maam', 'all', 'some', 'total', 'overall', 'altogether', 'whole', 'many', 'much', 'how', 'where', 'when', 'why', 'want', 'need', 'just', 'only', 'also',
  'am', 'as', 'its', 'then', 'than', 'say', 'said', 'into', 'over', 'under', 'yes', 'yeah', 'sure', 'same', 'like', 'more', 'less', 'very',
  'motham', 'mottham', 'moththam', 'sollu', 'sollunga', 'sol', 'kaatu', 'kaattu', 'iruku', 'irukku', 'irukka', 'irukkaa', 'irukkanga', 'irukaanga', 'irukaru', 'irukkaru', 'irundhuchu',
  'irunthuchu', 'panna', 'pannen', 'panninen', 'panniten', 'pannirukken', 'pannanga', 'pannirukaanga', 'pannaru', 'pannirukkaru', 'aachu', 'achu', 'aagudhu', 'aaguthu', 'kudu', 'kudunga',
  'venum', 'vendum', 'paaru', 'paarunga', 'la', 'le', 'ku', 'oda', 'ode', 'da', 'di', 'pa', 'ma', 'anna', 'akka', 'ka', 'ah', 'ya', 'evanga', 'ellam', 'ellaam', 'than', 'thaan', 'dhaan',
  'ivlo', 'innum', 'ippo', 'ipo', 'eppo', 'enna', 'yenna', 'inga', 'anga', 'konjam', 'seri', 'sari', 'romba', 'nu', 'nga', 'ngala', 'unga', 'ungaluku', 'namma', 'naama', 'adhu', 'idhu', 'athu',
  'ithu', 'oru', 'rendu', 'tamil', 'thamizh', 'tamizh', 'english', 'language', 'pannunga', 'sollungo', 'theriyuma', 'theriyum', 'irukkaa', 'irukkuma', 'irundha', 'pannalam', 'kekkuren',
];

export const FILLER_TA: string[] = [
  'என்ன*', 'சொல்*', 'உள்ள*', 'இருக்*', 'இருந்த*', 'இருந்து*', 'இருந்துச்*', 'செய்*', 'செஞ்*', 'பண்ண*', 'பண்ணு*', 'பண்ணி*', 'ஆன*', 'ஆகி*', 'ஆச்*', 'ஆகு*', 'கொடு*', 'குடு*', 'வேண்டும்*',
  'வேணும்*', 'தெரி*', 'ஒரு', 'அந்த', 'இந்த', 'அது', 'இது', 'மற்றும்', 'எப்போ*', 'எப்ப*', 'இப்போ*', 'இப்ப*', 'இன்னும்*', 'தான்', 'மொத்த*', 'எல்லா*', 'அனைத்து*', 'ப்ரீகான்*', 'பிரீகான்*',
  'நீங்கள்*', 'நீங்க*', 'உங்க*', 'நாம்*', 'நாங்க*', 'நம்ம*', 'எங்க*', 'எது*', 'அவர்*', 'அவங்க*', 'அவரு*', 'கொஞ்சம்*', 'சரி*', 'ரொம்ப*', 'தமிழ்*', 'தமிழில்*', 'இங்கிலீஷ்*', 'ஆங்கில*',
  'பத்தி', 'அப்படி*', 'எப்படி*', 'என்று', 'என', 'ஆக', 'கூட', 'மட்டும்*', 'தயவு*', 'தயவுசெய்து*', 'பிளீஸ்*', 'ப்ளீஸ்*', 'சார்*', 'மேடம்*', 'அண்ணா*', 'அக்கா*', 'ஓகே*',
  'ஆமா*', 'நடந்த*', 'நடந்திருக்*', 'பிடி*', 'கேட்*', 'கேக்*', 'வச்*', 'வைச்*', 'வைத்த*', 'போட்ட*', 'போட்டு*',
];

// --- Matching ----------------------------------------------------------------------------

interface Stem {
  stem: string;
  canon: string;
}

const EXACT = new Map<string, string>();
const STEMS: Stem[] = [];
for (const [canon, variants] of CANON) {
  for (const v of variants) {
    if (v.endsWith('*')) STEMS.push({ stem: v.slice(0, -1), canon });
    else if (!EXACT.has(v)) EXACT.set(v, canon);
  }
}
STEMS.sort((a, b) => b.stem.length - a.stem.length);
const CANONICAL = new Set(CANON.flatMap(([canon]) => canon.split(' ')).concat(['personsplit']));

const FILLER_EXACT = new Set(FILLER.filter((w) => !w.endsWith('?')));
const FILLER_STEMS = FILLER_TA.filter((w) => w.endsWith('*')).map((w) => w.slice(0, -1));
const FILLER_TA_EXACT = new Set(FILLER_TA.filter((w) => !w.endsWith('*') && !w.endsWith('?')));

/** The canonical token(s) a word stands for, or null. "லீடர்" -> ["lead"], "அழைக்காத" -> ["call", "not"]. */
export function canonOf(word: string): string[] | null {
  // A phrase already turned into its canonical token ("src_whatsapp").
  if (CANONICAL.has(word)) return [word];
  const exact = EXACT.get(word);
  if (exact) return exact.split(' ');
  for (const s of STEMS) if (word.startsWith(s.stem)) return s.canon.split(' ');
  return null;
}

/** A word that carries no meaning (and is never a name). */
export function isFiller(word: string): boolean {
  if (FILLER_EXACT.has(word) || FILLER_TA_EXACT.has(word)) return true;
  return FILLER_STEMS.some((s) => word.startsWith(s));
}

/** Apply the multi-word phrases. */
export function applyPhrases(text: string): string {
  let t = ` ${text} `;
  for (const [re, canon] of PHRASES) t = t.replace(re, canon);
  return t.replace(/\s+/g, ' ').trim();
}

/** The canonical tokens that are subjects (what a question is about), not values or splits. */
export const SUBJECT_TOKENS = new Set(['lead', 'created', 'call', 'connected', 'talktime', 'followup', 'overdue', 'sitevisit', 'won', 'revenue', 'handover', 'summary', 'top', 'update']);

/** Tamil city names (and common spellings) -> the English names leads are saved with. */
export const CITY_ALIASES: [string[], string[]][] = [
  [['கோவை*', 'கோயம்புத்தூர்*', 'கோயமுத்தூர்*', 'kovai', 'covai', 'cbe'], ['Coimbatore']],
  [['சேலம்*', 'சேலத்*'], ['Salem']],
  [['சென்னை*', 'madras'], ['Chennai']],
  [['செங்கல்பட்டு*', 'செங்கல்பட்ட*'], ['Chengalpattu', 'Chengalpet']],
  [['திருச்சி*', 'திருச்சிராப்பள்ளி*', 'trichy', 'tiruchi', 'tiruchirappalli', 'trichirappalli'], ['Trichy', 'Tiruchi', 'Tiruchirappalli']],
  [['ஓசூர்*'], ['Hosur']],
  [['ஆவடி*'], ['Avadi']],
  [['மதுரை*'], ['Madurai']],
  [['ஈரோடு*', 'ஈரோட்*'], ['Erode']],
  [['திருப்பூர்*'], ['Tiruppur', 'Tirupur']],
  [['வேலூர்*'], ['Vellore']],
  [['திருநெல்வேலி*', 'நெல்லை*'], ['Tirunelveli']],
  [['தஞ்சாவூர்*', 'தஞ்சை*'], ['Thanjavur', 'Tanjore']],
  [['கரூர்*'], ['Karur']],
  [['நாமக்கல்*'], ['Namakkal']],
  [['பொள்ளாச்சி*'], ['Pollachi']],
  [['காஞ்சிபுரம்*', 'காஞ்சி*'], ['Kanchipuram']],
  [['தாம்பரம்*'], ['Tambaram']],
  [['பாண்டிச்சேரி*', 'புதுச்சேரி*', 'பாண்டி*'], ['Pondicherry', 'Puducherry']],
  [['கிருஷ்ணகிரி*'], ['Krishnagiri']],
  [['தர்மபுரி*'], ['Dharmapuri']],
  [['திண்டுக்கல்*'], ['Dindigul']],
  [['கும்பகோணம்*'], ['Kumbakonam']],
  [['நாகர்கோவில்*'], ['Nagercoil']],
  [['தூத்துக்குடி*'], ['Thoothukudi', 'Tuticorin']],
  [['பெங்களூர்*', 'பெங்களூரு*', 'bengaluru', 'bangalore'], ['Bangalore', 'Bengaluru']],
  [['மேட்டுப்பாளையம்*'], ['Mettupalayam']],
  [['திருவள்ளூர்*'], ['Tiruvallur', 'Thiruvallur']],
  [['கடலூர்*'], ['Cuddalore']],
  [['விழுப்புரம்*'], ['Villupuram']],
];

/** The English city names a word stands for (from the alias list), or null. */
export function cityAliasOf(word: string): string[] | null {
  for (const [variants, cities] of CITY_ALIASES) {
    for (const v of variants) {
      if (v.endsWith('*') ? word.startsWith(v.slice(0, -1)) : word === v) return cities;
    }
  }
  return null;
}

/** Valid sump sizes (CLAUDE.md "Products"). */
export const SUMP_SIZES = [3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000];
