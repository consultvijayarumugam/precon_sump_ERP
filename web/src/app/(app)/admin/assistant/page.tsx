"use client";

import { useAuth } from "@/components/auth-provider";
import { ErrorText, NoAccess, PageHeader, panelClass, tableClass, tableWrapClass, tbodyClass, tdClass, thClass, theadClass } from "@/components/ui";
import { ROLE_WORDS, type UnansweredList } from "@/lib/assistant";
import { formatDateTime } from "@/lib/crm";
import { TAGS } from "@/lib/tags";
import { useApi } from "@/lib/use-api";

/**
 * Questions the Precon assistant couldn't answer: what people asked, in which language,
 * their role and when. Used to decide which new question types to add.
 */
export default function AssistantQuestionsPage() {
  const { can } = useAuth();
  const allowed = can(TAGS.ASSISTANT_REVIEW);
  const { data, error } = useApi<UnansweredList>(allowed ? "/assistant/unanswered" : null);
  if (!allowed) return <NoAccess tag={TAGS.ASSISTANT_REVIEW} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assistant questions"
        subtitle={`Questions the Precon voice assistant couldn't answer yet${data ? ` (${data.total} in all)` : ""}. Answered questions aren't stored.`}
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
              <th className={thClass}>Language</th>
              <th className={thClass}>Asked by</th>
            </tr>
          </thead>
          <tbody className={tbodyClass}>
            {data?.recent.map((q) => (
              <tr key={q.id}>
                <td className={`${tdClass} whitespace-nowrap text-neutral-500`}>{formatDateTime(q.createdAt)}</td>
                <td className={`${tdClass} break-words`} lang={q.language}>
                  {q.text}
                </td>
                <td className={tdClass}>{q.language === "ta" ? "Tamil" : "English"}</td>
                <td className={tdClass}>
                  {q.user?.fullName ?? "Removed user"}
                  <span className="block text-xs text-neutral-500">{ROLE_WORDS[q.roleKey] ?? q.roleKey}</span>
                </td>
              </tr>
            ))}
            {data && data.recent.length === 0 && (
              <tr>
                <td colSpan={4} className={`${tdClass} text-neutral-500`}>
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
