"use client";

import { useState } from "react";
import { Loader2, Send, UserCircle, X } from "lucide-react";
import { useBusinessDate, useCurrentProfile, useDeleteTimeOffRequest, useMyTimeOff, useRequestTimeOff } from "@/lib/hooks";
import type { TimeOffType } from "@/lib/payroll";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useToast } from "@/components/ui/Feedback";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";
import { useDates, useDays } from "../../admin/payroll/_components/shared";

const CARD = "bg-card rounded-2xl shadow-sm shadow-warm-roast/5 border border-warm-roast/10";

export default function StaffTimeOffPage() {
  const t = useT();
  const { data: profile } = useCurrentProfile();
  const { data: today } = useBusinessDate();

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-heading text-expresso">{t("timeOff.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("timeOff.subtitle")}</p>
      </div>
      {!profile || !today ? (
        <Loader2 className="w-6 h-6 mx-auto animate-spin text-expresso/40" />
      ) : profile.role === "admin" ? (
        // The till's shared account is nobody's in particular.
        <div className={cn(CARD, "flex items-start gap-3 p-4 sm:p-6")}>
          <UserCircle className="w-5 h-5 shrink-0 mt-0.5 text-warm-roast" />
          <div>
            <h2 className="font-bold text-expresso">{t("timeOff.sharedAccount")}</h2>
            <p className="text-sm text-expresso/60 mt-1">{t("timeOff.sharedAccountHelp")}</p>
          </div>
        </div>
      ) : (
        <>
          <RequestForm today={today} />
          <Mine />
        </>
      )}
    </div>
  );
}

function RequestForm({ today }: { today: string }) {
  const t = useT();
  const toast = useToast();
  const requestMut = useRequestTimeOff();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const valid = start >= today && end >= start;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || requestMut.isPending) return;
    requestMut.mutate(
      { start_date: start, end_date: end, note: note.trim() || null },
      {
        onSuccess: () => {
          setStart("");
          setEnd("");
          setNote("");
          toast(t("timeOff.requested"), "success");
        },
        onError: () => toast(t("timeOff.failedToRequest")),
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} className={cn(CARD, "p-4 sm:p-6 space-y-4")}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Label className="block">
          <span className="mb-1 block">{t("timeOff.from")}</span>
          <Input
            type="date"
            min={today}
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (e.target.value > end) setEnd(e.target.value);
            }}
          />
        </Label>
        <Label className="block">
          <span className="mb-1 block">{t("timeOff.until")}</span>
          <Input type="date" min={start || today} value={end} onChange={(e) => setEnd(e.target.value)} />
        </Label>
      </div>
      <Label className="block">
        <span className="mb-1 block">{t("timeOff.note")}</span>
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} autoComplete="off" />
      </Label>
      <Button type="submit" className="w-full" disabled={!valid} isLoading={requestMut.isPending} leftIcon={<Send className="w-4 h-4" />}>
        {t("timeOff.request")}
      </Button>
    </form>
  );
}

function Mine() {
  const t = useT();
  const toast = useToast();
  const { range } = useDates();
  const days = useDays();
  const { data, isError } = useMyTimeOff();
  const deleteMut = useDeleteTimeOffRequest();

  return (
    <section className={cn(CARD, "overflow-hidden")}>
      <h2 className="font-bold text-expresso p-4 sm:px-6 border-b border-warm-roast/10">{t("timeOff.mine")}</h2>
      {isError && <p className="px-4 sm:px-6 py-4 text-sm text-destructive">{t("timeOff.failedToLoad")}</p>}
      {!data ? (
        !isError && <Loader2 className="w-5 h-5 my-6 mx-auto animate-spin text-expresso/40" />
      ) : data.requests.length + data.granted.length === 0 ? (
        <p className="px-4 sm:px-6 py-6 text-sm text-expresso/60">{t("timeOff.empty")}</p>
      ) : (
        <ul className="divide-y divide-warm-roast/10">
          {data.requests.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 sm:px-6 py-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-expresso">{range(r.start_date, r.end_date)}</p>
                <p className={cn("text-xs mt-0.5", r.rejected ? "text-destructive" : "text-expresso/60")}>
                  {t(r.rejected ? "timeOff.rejected" : "timeOff.pending")}
                </p>
                {r.note && <p className="text-xs text-expresso/60 mt-0.5 break-words">{r.note}</p>}
              </div>
              <Button
                variant="secondary"
                className="shrink-0"
                disabled={deleteMut.isPending}
                leftIcon={<X className="w-4 h-4" />}
                onClick={() => deleteMut.mutate(r.id, { onError: () => toast(t("timeOff.failedToRemove")) })}
              >
                {t("timeOff.remove")}
              </Button>
            </li>
          ))}
          {data.granted.map((o) => (
            <li key={o.id} className="px-4 sm:px-6 py-3">
              <p className="font-medium text-expresso">{range(o.start_date, o.end_date)}</p>
              <p className="text-xs text-expresso/60 mt-0.5">
                {t(`payroll.types.${o.type as TimeOffType}`)} · {days(o.days)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
