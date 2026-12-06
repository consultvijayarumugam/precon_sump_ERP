"use client";

import { ChevronRight, Loader2, Mic, Send, Square, Volume2, X } from "lucide-react";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiPost } from "@/lib/api";
import {
  LANG_LABEL,
  NO_TAMIL_VOICE,
  pickVoice,
  questionToSend,
  recognitionProblem,
  SPEECH_LOCALE,
  STARTERS,
  WORDS,
  type AssistantLang,
  type AssistantReply,
} from "@/lib/assistant";
import { buttonCompactClass, inputClass } from "@/components/ui";

// The browser's speech recognition (Chrome/Edge/Safari name it webkitSpeechRecognition).
interface RecognitionResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionClass(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const read = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: just not remembered
  }
};

/**
 * "Ask Precon": a voice (or typed) question about your leads, calls and follow-ups, in
 * English or Tamil. The answer is shown and read aloud; list rows open the lead. Only listens
 * after a click on the mic, never in the background. Read-only: it can't change anything.
 */
function AssistantPanel({ onClose }: { onClose: () => void }) {
  const [lang, setLangState] = useState<AssistantLang>(() => (read("precon.assistant.lang", "en") === "ta" ? "ta" : "en"));
  const [speak, setSpeakState] = useState(() => read("precon.assistant.speak", "1") === "1");
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<AssistantReply | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noTamilVoice, setNoTamilVoice] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canListen = recognitionClass() !== null;

  const setLang = (l: AssistantLang) => {
    write("precon.assistant.lang", l);
    setLangState(l);
    setNoTamilVoice(false);
  };
  const setSpeak = (on: boolean) => {
    write("precon.assistant.speak", on ? "1" : "0");
    setSpeakState(on);
    if (!on) window.speechSynthesis?.cancel();
  };

  useEffect(() => {
    // Some browsers fill the voice list a moment after the page loads.
    window.speechSynthesis?.getVoices();
    return () => {
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const say = useCallback(
    (r: AssistantReply) => {
      const synth = window.speechSynthesis;
      if (!synth) return;
      synth.cancel();
      if (!speak) return;
      const voice = pickVoice(synth.getVoices(), r.lang);
      if (r.lang === "ta" && !voice) {
        setNoTamilVoice(true);
        return;
      }
      const u = new SpeechSynthesisUtterance(r.speech);
      u.lang = SPEECH_LOCALE[r.lang];
      if (voice) u.voice = voice;
      synth.speak(u);
    },
    [speak],
  );

  const ask = useCallback(
    async (raw: string) => {
      const text = questionToSend(raw);
      if (!text) return;
      setBusy(true);
      setError(null);
      setProblem(null);
      setNoTamilVoice(false);
      setHeard(text);
      try {
        const r = await apiPost<AssistantReply>("/assistant/ask", { text, lang });
        setReply(r);
        setTyped("");
        say(r);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not get an answer. Try again.");
      } finally {
        setBusy(false);
      }
    },
    [lang, say],
  );

  function startListening() {
    setProblem(null);
    setError(null);
    window.speechSynthesis?.cancel();
    const Ctor = recognitionClass();
    if (!Ctor) {
      setProblem(recognitionProblem("unsupported", lang));
      input.current?.focus();
      return;
    }
    let finalText = "";
    try {
      const r = new Ctor();
      r.lang = SPEECH_LOCALE[lang];
      r.interimResults = true;
      r.continuous = false;
      r.maxAlternatives = 1;
      r.onresult = (e) => {
        const last = e.results[e.results.length - 1];
        const t = last[0]?.transcript ?? "";
        setHeard(t);
        if (last.isFinal) finalText = t;
      };
      r.onerror = (e) => {
        setProblem(recognitionProblem(e.error, lang));
      };
      r.onend = () => {
        setListening(false);
        recognition.current = null;
        if (finalText) void ask(finalText);
      };
      recognition.current = r;
      setHeard("");
      r.start();
      setListening(true);
    } catch {
      setListening(false);
      setProblem(recognitionProblem("other", lang));
    }
  }

  const w = WORDS[lang];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void ask(typed);
  };

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Ask Precon">
      <button className="absolute inset-0 bg-neutral-950/40" aria-label="Close" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-xl dark:bg-neutral-950">
        <div className="flex items-center gap-2 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
          <h2 className="text-base font-semibold">Ask Precon</h2>
          <div className="ml-auto flex rounded-lg border border-neutral-200 p-0.5 dark:border-neutral-700" role="radiogroup" aria-label="Language">
            {(["en", "ta"] as const).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={lang === l}
                disabled={listening}
                onClick={() => setLang(l)}
                className={`rounded-md px-3 py-1 text-sm font-medium ${lang === l ? "bg-[var(--ps-blue-600)] text-white" : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"}`}
              >
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
          <button onClick={onClose} className="rounded-md p-2 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="flex flex-col items-center gap-2 py-2">
            <button
              onClick={listening ? () => recognition.current?.stop() : startListening}
              disabled={busy}
              aria-label={listening ? "Stop listening" : "Ask by voice"}
              className={`grid size-24 place-items-center rounded-full text-white shadow-md transition ${listening ? "bg-red-600 hover:bg-red-700" : "bg-[var(--ps-blue-600)] hover:brightness-110"} disabled:opacity-50 ${canListen ? "" : "opacity-60"}`}
            >
              {listening ? <Square className="size-9" /> : <Mic className="size-10" />}
            </button>
            <p className="text-sm font-medium text-neutral-600 dark:text-neutral-300">{busy ? w.thinking : listening ? w.listening : w.tapToSpeak}</p>
          </div>

          {problem && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">{problem}</p>}

          <form onSubmit={submit} className="flex gap-2">
            <input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={w.typeHere} maxLength={500} className={inputClass} aria-label={w.typeHere} disabled={busy} />
            <button type="submit" className={buttonCompactClass} disabled={busy || !questionToSend(typed)}>
              <Send className="size-4" /> {w.ask}
            </button>
          </form>

          <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
            <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} className="size-4" />
            {w.speakAnswers}
          </label>

          {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}

          {(heard || busy) && (
            <div className="rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{w.youAsked}</p>
              <p className="mt-1 italic">{heard || "…"}</p>
            </div>
          )}

          {busy && <Loader2 className="mx-auto size-6 animate-spin text-[var(--ps-blue-600)]" />}

          {reply && !busy && (
            <div className="rounded-xl border border-neutral-200 p-3 dark:border-neutral-800" aria-live="polite">
              <div className="flex items-start gap-2">
                <p className="flex-1 text-[17px] font-semibold leading-snug">{reply.text}</p>
                {speak && (
                  <button onClick={() => say(reply)} className="rounded-md p-1.5 text-[var(--ps-blue-600)] hover:bg-neutral-100 dark:hover:bg-neutral-800" aria-label="Read the answer again">
                    <Volume2 className="size-5" />
                  </button>
                )}
              </div>
              {reply.understood && <p className="mt-1 text-xs text-neutral-500">{reply.lang === "ta" ? "புரிந்தது" : "Understood as"}: {reply.understood}</p>}
              {reply.items && reply.items.length > 0 && (
                <ul className="mt-2 divide-y divide-neutral-100 dark:divide-neutral-800">
                  {reply.items.map((item, i) => {
                    const body = (
                      <>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">{item.title}</span>
                          {item.detail && <span className="block text-sm text-neutral-500">{item.detail}</span>}
                        </span>
                        {(item.leadId || !reply.answered) && <ChevronRight className="size-4 shrink-0 text-neutral-400" />}
                      </>
                    );
                    return (
                      <li key={`${item.leadId ?? item.title}-${i}`}>
                        {item.leadId ? (
                          <Link href={`/leads/${item.leadId}`} onClick={onClose} className="flex items-center gap-2 py-2 hover:bg-neutral-50 dark:hover:bg-neutral-900">
                            {body}
                          </Link>
                        ) : !reply.answered ? (
                          <button onClick={() => void ask(item.title)} className="flex w-full items-center gap-2 py-2 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900">
                            {body}
                          </button>
                        ) : (
                          <div className="flex items-center gap-2 py-2">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {noTamilVoice && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">{NO_TAMIL_VOICE}</p>}

          {!reply && !busy && (
            <div className="rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{w.tryAsking}</p>
              <ul className="mt-1 divide-y divide-neutral-100 dark:divide-neutral-800">
                {STARTERS[lang].map((s) => (
                  <li key={s}>
                    <button onClick={() => void ask(s)} className="flex w-full items-center gap-2 py-2 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900">
                      <span className="flex-1">{s}</span>
                      <ChevronRight className="size-4 text-neutral-400" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

/** The header button that opens "Ask Precon". */
export function AssistantButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open]);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-md p-2 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
        aria-label="Ask Precon, the voice assistant"
        title="Ask Precon"
      >
        <Mic className="size-5" />
      </button>
      {open && <AssistantPanel onClose={() => setOpen(false)} />}
    </>
  );
}
