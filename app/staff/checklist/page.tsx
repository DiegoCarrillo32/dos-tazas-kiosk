"use client";

import { Loader2 } from "lucide-react";
import { useBusinessDate, useChecklist, useCurrentProfile, useTickTask } from "@/lib/hooks";
import type { ChecklistList, ChecklistTask } from "@/lib/queries";
import { Checkbox } from "@/components/ui/Checkbox";
import { useToast } from "@/components/ui/Feedback";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";

const LISTS: ChecklistList[] = ["open", "close"];

export default function StaffChecklistPage() {
  const t = useT();
  const { data: tasks, isError } = useChecklist();
  const { data: today } = useBusinessDate();

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-heading text-expresso">{t("checklist.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("checklist.subtitle")}</p>
      </div>
      {isError && <p className="text-sm text-destructive">{t("checklist.failedToLoad")}</p>}
      {!tasks || !today ? (
        !isError && <Loader2 className="w-6 h-6 mx-auto animate-spin text-expresso/40" />
      ) : (
        LISTS.map((list) => <List key={list} list={list} tasks={tasks.filter((x) => x.list === list)} today={today} />)
      )}
    </div>
  );
}

function List({ list, tasks, today }: { list: ChecklistList; tasks: ChecklistTask[]; today: string }) {
  const t = useT();
  const { lang } = useLanguage();
  const toast = useToast();
  const { data: profile } = useCurrentProfile();
  const tickMut = useTickTask();

  const formatWhen = (iso: string, withDay: boolean) =>
    new Date(iso).toLocaleString(lang, {
      ...(withDay && { day: "numeric", month: "short" }),
      hour: "numeric",
      minute: "2-digit",
    });

  return (
    <section className="bg-card rounded-2xl shadow-sm shadow-warm-roast/5 border border-warm-roast/10 overflow-hidden">
      <div className="flex items-center justify-between gap-3 p-4 sm:px-6 border-b border-warm-roast/10">
        <h2 className="font-bold text-expresso">{t(`checklist.${list}`)}</h2>
        <span className="text-sm text-expresso/60">
          {t("checklist.progress", { done: tasks.filter((x) => x.done[0]?.date === today).length, total: tasks.length })}
        </span>
      </div>
      {tasks.length === 0 && <p className="px-4 sm:px-6 py-6 text-sm text-expresso/60">{t("checklist.empty")}</p>}
      <ul className="divide-y divide-warm-roast/10">
        {tasks.map((task) => {
          // Newest first, so [0] is today's tick or the last time it was done.
          const last = task.done[0];
          const done = last?.date === today;
          const locked = done && last.done_by !== profile?.id && profile?.role !== "admin";
          const who = [last?.person?.first_name, last && formatWhen(last.done_at, !done)].filter(Boolean).join(" · ");
          return (
            <li key={task.id}>
              <label className="flex items-center gap-4 px-4 sm:px-6 py-3 min-h-[56px] cursor-pointer has-[:disabled]:cursor-default">
                <Checkbox
                  checked={done}
                  disabled={locked || tickMut.isPending}
                  onChange={(e) =>
                    tickMut.mutate(
                      { id: task.id, done: e.target.checked },
                      { onError: () => toast(t("checklist.failedToTick")) }
                    )
                  }
                  className="shrink-0"
                />
                <span className="min-w-0">
                  <span className="block font-medium text-expresso break-words">{task.name}</span>
                  {last && (
                    <span className="block text-xs text-expresso/60 mt-0.5">
                      {done ? who : t("checklist.lastTime", { date: who })}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
