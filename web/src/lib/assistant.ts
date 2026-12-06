// The "Precon" assistant in the browser: rules that don't need a browser (tested with `npm test`).
// Speech is heard with the browser's own speech recognition where it has one (Chrome, Edge,
// Safari), spoken with its own speech synthesis, and the CRM server answers the question.

export type AssistantLang = "en" | "ta";

export const SPEECH_LOCALE: Record<AssistantLang, string> = { en: "en-IN", ta: "ta-IN" };
export const LANG_LABEL: Record<AssistantLang, string> = { en: "English", ta: "தமிழ்" };

export interface AssistantItem {
  title: string;
  detail?: string;
  leadId?: string;
}

/** What kind of reply: a data answer, "Did you mean" choices, a greeting, help... */
export type AssistantReplyKind = "answer" | "choices" | "unknown" | "greeting" | "help" | "thanks" | "bye" | "refusal" | "which_person";

/** What POST /assistant/ask returns. When `answered` is false the items are questions to ask by tapping. */
export interface AssistantReply {
  lang: AssistantLang;
  intent: string | null;
  answered: boolean;
  kind?: AssistantReplyKind;
  /** What the question was understood as ("Site visits by Prasath today"). */
  understood?: string | null;
  question: string;
  text: string;
  speech: string;
  items?: AssistantItem[];
  period: { from: string; to: string; label: string } | null;
}

/** How the engine reads a logged question today. */
export interface ReadNow {
  decision: string;
  understood: string | null;
  choices: { intent: string; text: string }[];
  tokens: string[];
}

export interface UnansweredQuestion {
  id: string;
  text: string;
  language: string;
  roleKey: string;
  createdAt: string;
  /** "unknown" (refused) or "choices" ("Did you mean" shown). */
  outcome: string;
  /** How it was read when asked. */
  understood: { decision: string; tokens: string[]; choices: { intent: string; score: number; en: string }[] } | null;
  /** What an admin said it meant. */
  meaning: string | null;
  meaningSetAt: string | null;
  meaningSetBy: { fullName: string } | null;
  user: { id: string; fullName: string } | null;
  now: ReadNow;
}

/** GET /assistant/unanswered (admin). */
export interface UnansweredList {
  total: number;
  recent: UnansweredQuestion[];
  repeated: { text: string; times: number; lastAt: string }[];
}

/** The meanings to offer an admin for a logged question: today's reading first, then what was offered then. */
export function meaningOptions(q: Pick<UnansweredQuestion, "understood" | "now">): string[] {
  const all = [...(q.now.understood ? [q.now.understood] : []), ...q.now.choices.map((c) => c.text), ...(q.understood?.choices.map((c) => c.en) ?? [])];
  return [...new Set(all.map((t) => t.trim()).filter(Boolean))].slice(0, 5);
}

const WAKE = /^\s*(hey|hi|hai|hello|ok|okay|ஹே|ஹாய்|ஹலோ)[\s,.!]*(precon|pre con|pree con|precorn|preekon|prekon|ப்ரீகான்|பிரீகான்|ப்ரிகான்|பிரிகான்|ப்ரீகோன்|ப்ரீ கான்)[\s,.!:?-]*/i;

/** "Hey Precon, calls today?" -> "calls today?" (also "ஹே ப்ரீகான்"). The server does the same. */
export const stripWakeWord = (text: string) => text.replace(WAKE, "").trim();

/** The question to send: wake word removed, spaces tidied, at most 500 characters. Null if empty. */
export function questionToSend(text: string): string | null {
  const q = stripWakeWord(text).replace(/\s+/g, " ").trim();
  return q ? q.slice(0, 500) : null;
}

export interface WebVoice {
  lang: string;
  name: string;
  localService?: boolean;
}

/** A speech-synthesis voice for the language (Indian English first), or null if the browser has none. */
export function pickVoice<V extends WebVoice>(voices: V[], lang: AssistantLang): V | null {
  const norm = (l: string) => l.toLowerCase().replace("_", "-");
  if (lang === "ta") {
    const tamil = voices.filter((v) => /^(ta|tam)(-|$)/.test(norm(v.lang)));
    return tamil.find((v) => norm(v.lang) === "ta-in") ?? tamil[0] ?? null;
  }
  const english = voices.filter((v) => norm(v.lang).startsWith("en"));
  return english.find((v) => norm(v.lang) === "en-in") ?? english[0] ?? null;
}

export const NO_TAMIL_VOICE =
  "This browser has no Tamil voice, so the answer is only shown. To hear Tamil: on an Android phone, install Tamil in Settings → Text-to-speech → Speech Services by Google; on Windows, add Tamil under Settings → Time & language → Speech; or use the Precon Sump app.";

/** What a speech recognition error means, and that typing always works. Null = we stopped it. */
export function recognitionProblem(code: string, lang: AssistantLang): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "The browser isn't allowed to use the microphone here. Allow it from the lock icon in the address bar, or type your question.";
    case "no-speech":
      return "I didn't hear anything. Click the mic and speak, or type your question.";
    case "audio-capture":
      return "No microphone was found. Plug one in, or type your question.";
    case "network":
      return "The browser's speech recognition needs the internet. Check your connection, or type your question.";
    case "language-not-supported":
      return lang === "ta" ? "This browser can't recognise Tamil speech. Type your question (Tamil or English)." : "This browser can't recognise speech in English (India). Type your question.";
    case "unsupported":
      return "This browser can't take voice questions (Chrome, Edge and Safari can). Type your question instead.";
    default:
      return "Couldn't hear the question this time. Try again, or type it.";
  }
}

export const STARTERS: Record<AssistantLang, string[]> = {
  en: ["How many calls did I make today?", "My follow-ups today", "My overdue follow-ups", "Leads not called yet"],
  ta: ["இன்று நான் எத்தனை கால்கள் செய்தேன்?", "இன்று என் ஃபாலோ-அப்கள்", "நிலுவையில் உள்ள ஃபாலோ-அப்கள்", "இன்னும் கால் செய்யாத லீட்கள்"],
};

export const WORDS: Record<AssistantLang, { tapToSpeak: string; listening: string; thinking: string; typeHere: string; ask: string; youAsked: string; tryAsking: string; speakAnswers: string }> = {
  en: {
    tapToSpeak: "Click the mic and ask",
    listening: "Listening… click to stop",
    thinking: "Finding the answer…",
    typeHere: "Or type your question",
    ask: "Ask",
    youAsked: "You asked",
    tryAsking: "Try asking",
    speakAnswers: "Read answers aloud",
  },
  ta: {
    tapToSpeak: "மைக்கைக் கிளிக் செய்து கேளுங்கள்",
    listening: "கேட்கிறேன்… நிறுத்த கிளிக் செய்யவும்",
    thinking: "பதிலைத் தேடுகிறேன்…",
    typeHere: "அல்லது கேள்வியை டைப் செய்யுங்கள்",
    ask: "கேள்",
    youAsked: "உங்கள் கேள்வி",
    tryAsking: "இப்படிக் கேளுங்கள்",
    speakAnswers: "பதில்களை வாசித்துக் காட்டு",
  },
};

/** Role keys as people read them on the admin review page. */
export const ROLE_WORDS: Record<string, string> = { admin: "Admin", sales: "Sales", telecaller: "Telecaller", factory_supervisor: "Factory supervisor" };
