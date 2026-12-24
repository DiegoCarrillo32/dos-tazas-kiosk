"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useBusinessDate } from "@/lib/hooks";
import { UNLOCK_MS, lockPayroll, unlockPayroll } from "@/lib/payrollQueries";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";
import { RunsTab } from "./_components/RunsTab";
import { EmployeesTab } from "./_components/EmployeesTab";
import { TimeOffTab } from "./_components/TimeOffTab";
import { RatesTab } from "./_components/RatesTab";

const TABS = [
  { key: "runs", labelKey: "payroll.tabRuns", Tab: RunsTab },
  { key: "employees", labelKey: "payroll.tabEmployees", Tab: EmployeesTab },
  { key: "timeOff", labelKey: "payroll.tabTimeOff", Tab: TimeOffTab },
  { key: "rates", labelKey: "payroll.tabRates", Tab: RatesTab },
] as const;

export default function PayrollPage() {
  const t = useT();
  const qc = useQueryClient();
  const { data: today } = useBusinessDate();
  const [unlocked, setUnlocked] = useState(false);
  const [expired, setExpired] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("runs");

  // Locks after 30 minutes, and on leaving the section (the cleanup).
  useEffect(() => {
    if (!unlocked) return;
    const timer = setTimeout(() => {
      setExpired(true);
      setUnlocked(false);
    }, UNLOCK_MS);
    return () => {
      clearTimeout(timer);
      lockPayroll(qc);
    };
  }, [unlocked, qc]);

  const { Tab } = TABS.find((x) => x.key === tab)!;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-heading text-expresso">{t("payroll.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("payroll.subtitle")}</p>
      </div>

      {!unlocked ? (
        <Unlock expired={expired} onUnlock={() => setUnlocked(true)} />
      ) : today && (
        <>
          <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-warm-roast/10">
            {TABS.map((x) => (
              <button
                key={x.key}
                role="tab"
                aria-selected={x.key === tab}
                onClick={() => setTab(x.key)}
                className={cn(
                  "min-h-[44px] px-4 text-sm font-medium whitespace-nowrap border-b-2 transition-colors",
                  x.key === tab
                    ? "border-coffee-fruit text-expresso"
                    : "border-transparent text-expresso/60 hover:text-expresso"
                )}
              >
                {t(x.labelKey)}
              </button>
            ))}
          </div>
          <Tab today={today} />
        </>
      )}
    </div>
  );
}

function Unlock({ expired, onUnlock }: { expired: boolean; onUnlock: () => void }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setChecking(true);
    setError("");
    try {
      if (await unlockPayroll(password)) return onUnlock();
      setError(t("payroll.wrongPassword"));
    } catch {
      setError(t("payroll.unlockFailed"));
    }
    setPassword("");
    setChecking(false);
  };

  return (
    <form
      onSubmit={submit}
      className="max-w-md bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5 p-6 space-y-4"
    >
      <div className="flex items-start gap-3">
        <LockKeyhole className="w-5 h-5 shrink-0 mt-0.5 text-warm-roast" />
        <div>
          <h2 className="font-bold text-expresso">{t("payroll.lockedTitle")}</h2>
          <p className="text-sm text-expresso/60 mt-1">{t(expired ? "payroll.relocked" : "payroll.lockedHelp")}</p>
        </div>
      </div>
      <div>
        <Label htmlFor="payroll-password" className="mb-1 block">{t("payroll.password")}</Label>
        {/* Not "current-password": the till's browser would offer the saved one to anyone. */}
        <Input
          id="payroll-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error || undefined}
        />
      </div>
      <Button type="submit" disabled={!password} isLoading={checking} className="w-full">
        {t("payroll.unlock")}
      </Button>
    </form>
  );
}
