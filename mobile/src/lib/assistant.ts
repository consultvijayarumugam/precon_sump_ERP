// The "Precon" voice assistant on the phone: the rules that don't need a device (tested with
// `npm test`). Speech is heard by the phone's own speech recognition and spoken by its own
// text-to-speech; the question is answered by the CRM server (POST /assistant/ask).

export type AssistantLang = 'en' | 'ta';

/** Locales for Android's speech recognition and text-to-speech. */
export const SPEECH_LOCALE: Record<AssistantLang, string> = { en: 'en-IN', ta: 'ta-IN' };

export const LANG_LABEL: Record<AssistantLang, string> = { en: 'English', ta: 'தமிழ்' };

export interface AssistantItem {
  title: string;
  detail?: string;
  leadId?: string;
}

/** What POST /assistant/ask returns. */
export interface AssistantReply {
  lang: AssistantLang;
  intent: string | null;
  answered: boolean;
  question: string;
  text: string;
  speech: string;
  items?: AssistantItem[];
  period: { from: string; to: string; label: string } | null;
}

const WAKE = /^\s*(hey|hi|hai|hello|ok|okay|ஹே|ஹாய்|ஹலோ)[\s,.!]*(precon|pre con|pree con|precorn|preekon|prekon|ப்ரீகான்|பிரீகான்|ப்ரிகான்|பிரிகான்|ப்ரீகோன்|ப்ரீ கான்)[\s,.!:?-]*/i;

/** "Hey Precon, calls today?" -> "calls today?" (also "ஹே ப்ரீகான்"). The server does the same. */
export function stripWakeWord(text: string): string {
  return text.replace(WAKE, '').trim();
}

/** The question to send: wake word removed, spaces tidied. Null when nothing is left to ask. */
export function questionToSend(text: string): string | null {
  const q = stripWakeWord(text).replace(/\s+/g, ' ').trim();
  return q.length > 0 ? q.slice(0, 500) : null;
}

export interface VoiceInfo {
  identifier: string;
  language: string;
  name?: string;
}

/**
 * The text-to-speech voice for a language, or null when the phone has none. Tamil: any
 * "ta" voice (ta-IN, ta_IN, tam). English: Indian English first, then any English.
 */
export function pickVoice(voices: VoiceInfo[], lang: AssistantLang): string | null {
  const norm = (l: string) => l.toLowerCase().replace('_', '-');
  if (lang === 'ta') {
    const tamil = voices.filter((v) => /^(ta|tam)(-|$)/.test(norm(v.language)));
    return (tamil.find((v) => norm(v.language) === 'ta-in') ?? tamil[0])?.identifier ?? null;
  }
  const english = voices.filter((v) => norm(v.language).startsWith('en'));
  return (english.find((v) => norm(v.language) === 'en-in') ?? english[0])?.identifier ?? null;
}

/** Shown when the phone can't speak Tamil (the answer is still on screen). */
export const TAMIL_VOICE_HELP = {
  title: 'No Tamil voice on this phone',
  body:
    'The answer is shown above. To hear Tamil answers, install a Tamil voice: Settings → System → Languages → Text-to-speech output → ' +
    'Speech Services by Google (tap the gear) → Install voice data → Tamil (India). Then ask again.',
  bodyTa: 'தமிழில் கேட்க: Settings → System → Languages → Text-to-speech output → Speech Services by Google → Install voice data → Tamil (India).',
};

export type HeardProblem = { message: string; offerSettings?: boolean } | null;

/** A plain reason for a speech recognition error, and what to do (always: you can type instead). */
export function recognitionProblem(code: string, lang: AssistantLang): HeardProblem {
  switch (code) {
    case 'aborted':
      return null; // we stopped it ourselves
    case 'not-allowed':
      return { message: 'The microphone is off for Precon Sump. Allow it in Settings, or type your question below.', offerSettings: true };
    case 'no-speech':
    case 'speech-timeout':
    case 'nomatch':
      return { message: "I didn't catch that. Tap the mic and speak, or type your question below." };
    case 'network':
      return { message: 'Speech recognition needs the internet right now. Check your connection, or type your question below.' };
    case 'language-not-supported':
      return {
        message:
          lang === 'ta'
            ? "This phone can't recognise Tamil speech yet. Add Tamil in Google voice typing (Settings → System → Languages → On-screen keyboard → Google voice typing → Languages), or type below."
            : "This phone can't recognise English (India) speech. Type your question below.",
      };
    case 'busy':
      return { message: 'The microphone is busy (another app may be using it). Try again in a moment, or type below.' };
    case 'audio-capture':
      return { message: "Couldn't use the microphone. Check no other app is recording, or type your question below." };
    case 'service-not-allowed':
    case 'unavailable':
      return { message: 'Speech recognition is not available on this phone. Type your question below.' };
    default:
      return { message: "Couldn't hear the question this time. Try again, or type it below." };
  }
}

/** Example questions shown before the first question (the server sends role-specific ones too). */
export const STARTERS: Record<AssistantLang, string[]> = {
  en: ['How many calls did I make today?', 'My follow-ups today', 'My overdue follow-ups', 'Leads not called yet'],
  ta: ['இன்று நான் எத்தனை கால்கள் செய்தேன்?', 'இன்று என் ஃபாலோ-அப்கள்', 'நிலுவையில் உள்ள ஃபாலோ-அப்கள்', 'இன்னும் கால் செய்யாத லீட்கள்'],
};

/** The words on the screen in each language (the rest of the app stays in English). */
export const WORDS: Record<AssistantLang, { tapToSpeak: string; listening: string; thinking: string; typeHere: string; ask: string; youAsked: string; tryAsking: string; speakAnswers: string }> = {
  en: {
    tapToSpeak: 'Tap the mic and ask',
    listening: 'Listening… tap to stop',
    thinking: 'Finding the answer…',
    typeHere: 'Or type your question',
    ask: 'Ask',
    youAsked: 'You asked',
    tryAsking: 'Try asking',
    speakAnswers: 'Read answers aloud',
  },
  ta: {
    tapToSpeak: 'மைக்கைத் தொட்டுக் கேளுங்கள்',
    listening: 'கேட்கிறேன்… நிறுத்தத் தொடவும்',
    thinking: 'பதிலைத் தேடுகிறேன்…',
    typeHere: 'அல்லது கேள்வியை டைப் செய்யுங்கள்',
    ask: 'கேள்',
    youAsked: 'உங்கள் கேள்வி',
    tryAsking: 'இப்படிக் கேளுங்கள்',
    speakAnswers: 'பதில்களை வாசித்துக் காட்டு',
  },
};
