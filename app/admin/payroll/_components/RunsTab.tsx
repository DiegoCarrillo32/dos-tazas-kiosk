"use client";

import { useState } from "react";
import { Check, ChevronDown, Info, Plus, Printer, Save, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Sheet } from "@/components/ui/Modal";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { useLocationSettings } from "@/lib/hooks";
import {
  useCreateRun,
  useDeleteRun,
  usePayrollEmployees,
  usePayrollRates,
  usePayrollRuns,
  useSetRunPaid,
  useTimeOff,
} from "@/lib/payrollQueries";
import {
  holidaysIn,
  payrollLine,
  periodDates,
  ratesFor,
  runTotals,
  worksIn,
  type PayrollLine,
  type PayrollRates,
  type PayrollRun,
} from "@/lib/payroll";
import { cn, formatMoney } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../../_components/Skeletons";
import { Breakdown, CARD, Empty, Field, useDates } from "./shared";

export function RunsTab({ today }: { today: string }) {
  const t = useT();
  const { data: runs, isError } = usePayrollRuns();
  const { data: employees } = usePayrollEmployees();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  if (isError) return <Empty error>{t("payroll.loadFailed")}</Empty>;
  if (!runs || !employees) return <CardListSkeleton rows={3} />;
  if (creating) return <NewRun today={today} runs={runs} onClose={() => setCreating(false)} />;

  return (
    <div className="space-y-4">
      <Button onClick={() => setCreating(true)} disabled={employees.length === 0} leftIcon={<Plus className="w-4 h-4" />}>
        {t("payroll.newRun")}
      </Button>
      {runs.length === 0 ? (
        <Empty>{t(employees.length === 0 ? "payroll.addEmployeeFirst" : "payroll.noRuns")}</Empty>
      ) : (
        runs.map((run) => (
          <RunCard
            key={run.id}
            run={run}
            today={today}
            open={openId === run.id}
            onToggle={() => setOpenId(openId === run.id ? null : run.id)}
            hasLater={runs.some((r) => r.period_start > run.period_end && r.period_start.slice(0, 7) === run.period_start.slice(0, 7))}
          />
        ))
      )}
    </div>
  );
}

function Totals({ lines }: { lines: PayrollLine[] }) {
  const t = useT();
  const totals = runTotals(lines);
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {[
        { label: t("payroll.totalNet"), value: totals.net, strong: true },
        { label: t("payroll.totalWithheld"), value: totals.withheld },
        { label: t("payroll.totalCharges"), value: totals.employerCharges },
        { label: t("payroll.totalCost"), value: totals.totalCost, note: t("payroll.totalCostNote") },
      ].map((x) => (
        <div key={x.label} className="rounded-2xl bg-muted/60 p-3 sm:p-4">
          <p className="text-xs font-medium text-expresso/60">{x.label}</p>
          <p className={cn("text-lg sm:text-xl font-bold mt-1 tabular-nums", x.strong ? "text-coffee-fruit" : "text-expresso")}>
            {formatMoney(x.value)}
          </p>
          {x.note && <p className="text-xs text-expresso/60 mt-0.5">{x.note}</p>}
        </div>
      ))}
    </div>
  );
}

function RunCard({
  run,
  today,
  open,
  onToggle,
  hasLater,
}: {
  run: PayrollRun;
  today: string;
  open: boolean;
  onToggle: () => void;
  hasLater: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { day, range } = useDates();
  const paidMut = useSetRunPaid();
  const deleteMut = useDeleteRun();
  const [payslip, setPayslip] = useState<PayrollLine | null>(null);
  const period = range(run.period_start, run.period_end);
  const lines = [...run.lines].sort((a, b) => a.employee_name.localeCompare(b.employee_name));

  const handleDelete = async () => {
    if (hasLater) return toast(t("payroll.deleteLaterFirst"));
    if (!(await confirmDialog(t("payroll.deleteRunConfirm", { period })))) return;
    deleteMut.mutate(run.id, { onError: () => toast(t("payroll.failedToDelete")) });
  };

  return (
    <section className={CARD}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 p-4 text-left min-h-[44px]"
      >
        <span className="min-w-0">
          <span className="block font-bold text-expresso">{period}</span>
          <span className={cn("block text-sm mt-0.5", run.paid_on ? "text-expresso/60" : "text-coffee-fruit font-medium")}>
            {run.paid_on ? t("payroll.paid", { date: day(run.paid_on) }) : t("payroll.pending")}
          </span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <span className="font-bold text-expresso tabular-nums">{formatMoney(runTotals(run.lines).net)}</span>
          <ChevronDown className={cn("w-5 h-5 text-expresso/40 transition-transform", open && "rotate-180")} />
        </span>
      </button>

      {open && (
        <div className="p-4 pt-0 space-y-4">
          <Totals lines={run.lines} />
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {lines.map((l) => (
              <div key={l.employee_id} className="rounded-2xl border border-warm-roast/10 p-4">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h3 className="font-bold text-expresso min-w-0 truncate">{l.employee_name}</h3>
                  <Button variant="ghost" size="sm" className="h-11" onClick={() => setPayslip(l)} leftIcon={<Printer className="w-4 h-4" />}>
                    {t("payroll.payslip")}
                  </Button>
                </div>
                <Breakdown line={l} rates={run.rates} start={run.period_start} end={run.period_end} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {run.paid_on ? (
              <Button
                variant="secondary"
                isLoading={paidMut.isPending}
                leftIcon={<Undo2 className="w-4 h-4" />}
                onClick={() => paidMut.mutate({ id: run.id, paid_on: null }, { onError: () => toast(t("payroll.failedToSave")) })}
              >
                {t("payroll.unmarkPaid")}
              </Button>
            ) : (
              <>
                <Button
                  isLoading={paidMut.isPending}
                  leftIcon={<Check className="w-4 h-4" />}
                  onClick={() => paidMut.mutate({ id: run.id, paid_on: today }, { onError: () => toast(t("payroll.failedToSave")) })}
                >
                  {t("payroll.markPaid")}
                </Button>
                <Button variant="secondary" onClick={handleDelete} isLoading={deleteMut.isPending} leftIcon={<Trash2 className="w-4 h-4" />}>
                  {t("common.delete")}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {payslip && <Payslip run={run} line={payslip} period={period} onClose={() => setPayslip(null)} />}
    </section>
  );
}

/** Printed like a receipt: `.receipt-print-area` is all that window.print() shows. */
function Payslip({ run, line, period, onClose }: { run: PayrollRun; line: PayrollLine; period: string; onClose: () => void }) {
  const t = useT();
  const { day } = useDates();
  const { data: settings } = useLocationSettings();
  return (
    <Sheet onClose={onClose} maxHeight="90dvh" wrapperClassName="no-print">
      <div className="receipt-print-area overflow-y-auto p-6 text-expresso">
        <div className="text-center mb-4">
          <p className="text-xl font-heading">{settings?.business_legal_name?.trim() || "Dos Tazas"}</p>
          <p className="font-bold mt-1">{t("payroll.payslipTitle")}</p>
          <p className="text-sm">{period}</p>
        </div>
        <p className="font-bold mb-2">{line.employee_name}</p>
        <Breakdown line={line} rates={run.rates} start={run.period_start} end={run.period_end} payslip />
        {run.paid_on && <p className="text-sm mt-2">{t("payroll.paid", { date: day(run.paid_on) })}</p>}
        <p className="text-sm mt-10 pt-1 border-t border-expresso/40">{t("payroll.signature")}</p>
      </div>
      <div className="no-print flex gap-3 p-4 border-t border-warm-roast/10">
        <Button variant="secondary" className="flex-1" onClick={onClose} leftIcon={<X className="w-4 h-4" />}>
          {t("common.close")}
        </Button>
        <Button className="flex-1" onClick={() => window.print()} leftIcon={<Printer className="w-4 h-4" />}>
          {t("common.print")}
        </Button>
      </div>
    </Sheet>
  );
}

// ─── New run ───────────────────────────────────────────────────────

/** This month's quincenas and the twelve months before, newest first. */
function recentPeriods(today: string) {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7))
    .flatMap((month) => [periodDates(month, "second"), periodDates(month, "first")])
    .filter((p) => p.start <= today);
}

/** Number fields are kept as text while typing so "0." and "" are allowed. */
type ExtrasText = Record<"overtimeHours" | "holidayDays" | "otherIncome" | "otherDeductions" | "otherIncomeNote" | "otherDeductionsNote", string>;
const EMPTY_TEXT: ExtrasText = {
  overtimeHours: "", holidayDays: "", otherIncome: "", otherDeductions: "", otherIncomeNote: "", otherDeductionsNote: "",
};
const num = (s: string) => Math.max(0, parseFloat(s) || 0);

function NewRun({ today, runs, onClose }: { today: string; runs: PayrollRun[]; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { range, shortDay } = useDates();
  const { data: employees = [] } = usePayrollEmployees();
  const { data: timeOff } = useTimeOff();
  const { data: allRates } = usePayrollRates();
  const createMut = useCreateRun();

  const saved = new Set(runs.map((r) => r.period_start));
  const periods = recentPeriods(today);
  const [start, setStart] = useState(() => (periods.find((p) => !saved.has(p.start)) ?? periods[0]).start);
  const [texts, setTexts] = useState<Record<string, ExtrasText>>({});

  if (!timeOff || !allRates) return <CardListSkeleton rows={3} />;

  const { end } = periods.find((p) => p.start === start)!;
  const rates = ratesFor(allRates, start);
  const firstHalf = runs.find((r) => r.period_end.slice(0, 7) === start.slice(0, 7) && r.period_start < start);
  const holidayList = holidaysIn(start, end);

  const lines: PayrollLine[] = !rates
    ? []
    : employees
        .filter((e) => worksIn(e, start, end))
        .map((employee) => {
          const x = texts[employee.id] ?? EMPTY_TEXT;
          return payrollLine({
            employee,
            start,
            end,
            rates,
            timeOff: timeOff.filter((o) => o.employee_id === employee.id),
            earlier: firstHalf?.lines.find((l) => l.employee_id === employee.id),
            extras: {
              overtimeHours: num(x.overtimeHours),
              holidayDays: num(x.holidayDays),
              otherIncome: num(x.otherIncome),
              otherDeductions: num(x.otherDeductions),
              otherIncomeNote: x.otherIncomeNote,
              otherDeductionsNote: x.otherDeductionsNote,
            },
          });
        });

  const handleSave = (rates: PayrollRates) => {
    const negative = lines.find((l) => l.net < 0);
    if (negative) return toast(t("payroll.negativeNet", { name: negative.employee_name }));
    createMut.mutate(
      { start, end, rates, lines },
      {
        onSuccess: onClose,
        onError: (err) => {
          const message = (err as { message?: string }).message ?? "";
          toast(
            t(
              message.includes("period_overlap")
                ? "payroll.errorOverlap"
                : message.includes("later_run_exists")
                  ? "payroll.errorLater"
                  : "payroll.failedToSave"
            )
          );
        },
      }
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="sm:w-72">
          <Field label={t("payroll.period")}>
            <Select value={start} onChange={(e) => setStart(e.target.value)}>
              {periods.map((p) => (
                <option key={p.start} value={p.start} disabled={saved.has(p.start)}>
                  {range(p.start, p.end)}
                  {saved.has(p.start) ? ` (${t("payroll.alreadySaved")})` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
      </div>

      {holidayList.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-expresso/80">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-warm-roast" />
          {t("payroll.holidaysHere", { days: holidayList.map(shortDay).join(" · ") })}
        </p>
      )}

      {!rates ? (
        <Empty>{t("payroll.noRates")}</Empty>
      ) : lines.length === 0 ? (
        <Empty>{t("payroll.nobody")}</Empty>
      ) : (
        <>
          <Totals lines={lines} />
          {lines.map((l) => {
            const x = texts[l.employee_id] ?? EMPTY_TEXT;
            const set = (k: keyof ExtrasText) => (e: React.ChangeEvent<HTMLInputElement>) =>
              setTexts({ ...texts, [l.employee_id]: { ...x, [k]: e.target.value } });
            const number = { type: "number", inputMode: "decimal", min: 0, step: "any", placeholder: "0" } as const;
            return (
              <section key={l.employee_id} className={cn(CARD, "p-4 sm:p-6 grid lg:grid-cols-2 gap-6")}>
                <div className="space-y-4">
                  <h3 className="text-lg font-heading text-expresso">{l.employee_name}</h3>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <Field label={t("payroll.overtimeHours")}>
                      <Input {...number} value={x.overtimeHours} onChange={set("overtimeHours")} />
                    </Field>
                    <Field label={t("payroll.holidayDays")}>
                      <Input {...number} value={x.holidayDays} onChange={set("holidayDays")} />
                    </Field>
                    <Field label={t("payroll.otherIncome")}>
                      <Input {...number} value={x.otherIncome} onChange={set("otherIncome")} />
                    </Field>
                    <Field label={t("payroll.note")}>
                      <Input value={x.otherIncomeNote} onChange={set("otherIncomeNote")} />
                    </Field>
                    <Field label={t("payroll.otherDeductions")}>
                      <Input {...number} value={x.otherDeductions} onChange={set("otherDeductions")} />
                    </Field>
                    <Field label={t("payroll.note")}>
                      <Input value={x.otherDeductionsNote} onChange={set("otherDeductionsNote")} />
                    </Field>
                  </div>
                </div>
                <Breakdown line={l} rates={rates} start={start} end={end} />
              </section>
            );
          })}
          <Button onClick={() => handleSave(rates)} isLoading={createMut.isPending} leftIcon={<Save className="w-4 h-4" />} className="w-full sm:w-auto">
            {t("payroll.saveRun")}
          </Button>
        </>
      )}
    </div>
  );
}
