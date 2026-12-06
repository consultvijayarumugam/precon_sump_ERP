"use client";

import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ErrorText, NoAccess, PageHeader, inputClass, panelClass, secondaryButtonClass, tableClass, tableWrapClass, tbodyClass, tdClass, thClass, theadClass } from "@/components/ui";
import { apiPatch } from "@/lib/api";
import { meaningOptions, ROLE_WORDS, type UnansweredList, type UnansweredQuestion } from "@/lib/assistant";
import { formatDateTime } from "@/lib/crm";
import { TAGS } from "@/lib/tags";
import { useAction, useApi } from "@/lib/use-api";

/**
 * Questions the Precon assistant refused, or answered with "Did you mean": what people asked,
 * how the assistant read it then and reads it now, and the meaning an admin teaches it. A
 * taught meaning applies to the same words in any order from then on.
 */
export default function AssistantQuestionsPage() {
  const { can } = useAuth();
  const allowed = can(TAGS.ASSISTANT_REVIEW);
  const { data, error, reload } = useApi<UnansweredList>(allowed ? "/assistant/unanswered" : null);
  if (!allowed) return <NoAccess tag={TAGS.ASSISTANT_REVIEW} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assistant questions"
        subtitle={`Questions the Precon assistant refused or wasn't sure about${data ? ` (${data.total} in all)` : ""}. Answered questions aren't stored. Teach a meaning and the same words are understood from then on.`}
      />
      <ErrorText error={error} />

      {data && data.repeated.length > 0 && (
        <section className={`${panelClass} p-4`}>
          <h2 className="text-sm font-semibold">Asked more than once</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
            {data.repeated.map((r) => (
              <li key={r.text} className="flex items-baseline gap-3 py-2">
                <span className="min-w-0 flex-1 break-words">{r.text}</span>
                <span className="shrink-0 font-semibold tabular-nums">{r.times}×</span>
                <span className="shrink-0 text-neutral-500">last {formatDateTime(r.lastAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className={`relative ${tableWrapClass}`}>
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>When</th>
              <th className={thClass}>Question</th>
              <th className={thClass}>Asked by</th>
              <th className={thClass}>What Precon understood</th>
              <th className={thClass}>Correct meaning</th>
            </tr>
          </thead>
          <tbody className={tbodyClass}>
            {data?.recent.map((q) => (
              <tr key={q.id} className="align-top">
                <td className={`${tdClass} whitespace-nowrap text-neutral-500`}>{formatDateTime(q.createdAt)}</td>
                <td className={`${tdClass} break-words`}>
                  <span lang={q.language}>{q.text}</span>
                  <span className="block text-xs text-neutral-500">
                    {q.language === "ta" ? "Tamil" : "English"} · {q.outcome === "choices" ? "offered “Did you mean”" : "refused"}
                  </span>
                </td>
                <td className={tdClass}>
                  {q.user?.fullName ?? "Removed user"}
                  <span className="block text-xs text-neutral-500">{ROLE_WORDS[q.roleKey] ?? q.roleKey}</span>
                </td>
                <td className={`${tdClass} min-w-56`}>
                  <Understood q={q} />
                </td>
                <td className={`${tdClass} min-w-72`}>
                  <MeaningEditor q={q} onSaved={reload} />
                </td>
              </tr>
            ))}
            {data && data.recent.length === 0 && (
              <tr>
                <td colSpan={5} className={`${tdClass} text-neutral-500`}>
                  No unanswered questions yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Understood({ q }: { q: UnansweredQuestion }) {
  const then = q.understood?.choices.map((c) => c.en) ?? [];
  return (
    <div className="space-y-1 text-sm">
      {q.now.understood ? (
        <p>
          <span className="text-xs font-semibold uppercase text-green-700 dark:text-green-400">Now answers</span>
          <span className="block">{q.now.understood}</span>
        </p>
      ) : q.now.choices.length > 0 ? (
        <p>
          <span className="text-xs font-semibold uppercase text-amber-700 dark:text-amber-400">Now asks “Did you mean”</span>
          <span className="block">{q.now.choices.map((c) => c.text).join(" · ")}</span>
        </p>
      ) : (
        <p className="text-xs font-semibold uppercase text-red-700 dark:text-red-400">Still not understood</p>
      )}
      {then.length > 0 && <p className="text-xs text-neutral-500">Offered then: {then.join(" · ")}</p>}
      {q.now.tokens.length > 0 && (
        <p className="text-xs text-neutral-500" title="Words as Precon read them: ?word = unknown word, [word] = matched a status, stage or city">
          Words: {q.now.tokens.join(" ")}
        </p>
      )}
    </div>
  );
}

function MeaningEditor({ q, onSaved }: { q: UnansweredQuestion; onSaved: () => void }) {
  const options = meaningOptions(q);
  const [text, setText] = useState(q.meaning ?? "");
  const { run, busy, error } = useAction();
  const save = (meaning: string | null) =>
    run(async () => {
      await apiPatch(`/assistant/unanswered/${q.id}/meaning`, { meaning });
      onSaved();
    });

  return (
    <div className="space-y-2 text-sm">
      {q.meaning && (
        <p className="rounded-md bg-green-50 px-2 py-1 text-green-900 dark:bg-green-950/40 dark:text-green-100">
          Means: <strong>{q.meaning}</strong>
          {q.meaningSetBy && <span className="block text-xs">by {q.meaningSetBy.fullName}{q.meaningSetAt ? `, ${formatDateTime(q.meaningSetAt)}` : ""}</span>}
        </p>
      )}
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {options.map((o) => (
            <button
              key={o}
              type="button"
              disabled={busy}
              onClick={() => {
                setText(o);
                void save(o);
              }}
              className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {o}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void save(text.trim());
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Site visits by Prasath today" maxLength={300} className={inputClass} aria-label={`Correct meaning of: ${q.text}`} />
        <button type="submit" className={secondaryButtonClass} disabled={busy || !text.trim()}>
          Save
        </button>
      </form>
      {q.meaning && (
        <button type="button" className="text-xs text-neutral-500 underline" disabled={busy} onClick={() => void save(null).then((ok) => ok && setText(""))}>
          Clear meaning
        </button>
      )}
      {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
