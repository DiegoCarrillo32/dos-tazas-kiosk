"use client";

import { Check, Loader2, X } from "lucide-react";
import { useCurrentProfile, useDeleteShortage, useShortages } from "@/lib/hooks";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Feedback";
import { cn } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";

/**
 * Open shortage notes. The admin marks any of them as done; in the team
 * area each account can only take back its own (the database enforces it).
 */
export function ShortageList({ isAdmin = false, subtitle }: { isAdmin?: boolean; subtitle?: string }) {
  const t = useT();
  const { lang } = useLanguage();
  const toast = useToast();
  const { data: profile } = useCurrentProfile();
  const { data: notes, isError } = useShortages();
  const deleteMut = useDeleteShortage();

  const formatWhen = (iso: string) =>
    new Date(iso).toLocaleString(lang, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  return (
    <section className="bg-card rounded-2xl shadow-sm shadow-warm-roast/5 border border-warm-roast/10 overflow-hidden">
      <div className="p-4 sm:px-6 border-b border-warm-roast/10">
        <h2 className="flex items-center gap-2 font-bold text-expresso">
          {isAdmin ? t("shortages.title") : t("shortages.open")}
          {!!notes?.length && (
            <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-xs font-bold bg-coffee-fruit text-white">
              {notes.length}
            </span>
          )}
        </h2>
        {subtitle && <p className="text-sm text-expresso/60 mt-1">{subtitle}</p>}
      </div>
      {isError && <p className="px-4 sm:px-6 py-4 text-sm text-destructive">{t("shortages.failedToLoad")}</p>}
      {!notes ? (
        !isError && <Loader2 className="w-5 h-5 my-6 mx-auto animate-spin text-expresso/40" />
      ) : notes.length === 0 ? (
        <p className="px-4 sm:px-6 py-6 text-sm text-expresso/60">{t("shortages.empty")}</p>
      ) : (
        <ul className="divide-y divide-warm-roast/10">
          {notes.map((note) => (
            <li key={note.id} className="flex items-center gap-3 px-4 sm:px-6 py-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-expresso break-words">{note.item}</p>
                <p className="text-xs text-expresso/60 mt-0.5">
                  {[note.author?.first_name, formatWhen(note.created_at)].filter(Boolean).join(" · ")}
                </p>
              </div>
              <span
                className={cn(
                  "shrink-0 px-2 py-0.5 rounded-full text-xs font-medium",
                  note.is_out
                    ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400"
                    : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"
                )}
              >
                {t(note.is_out ? "shortages.out" : "shortages.low")}
              </span>
              {(isAdmin || note.created_by === profile?.id) && (
                <Button
                  variant="secondary"
                  className="shrink-0"
                  disabled={deleteMut.isPending}
                  leftIcon={isAdmin ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
                  onClick={() =>
                    deleteMut.mutate(note.id, {
                      onSuccess: () => toast(t("shortages.doneToast", { item: note.item }), "success"),
                      onError: () => toast(t("shortages.failedToRemove")),
                    })
                  }
                >
                  {t(isAdmin ? "shortages.done" : "shortages.remove")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
