"use client";

import { Info } from "lucide-react";
import { Label } from "@/components/ui/Label";
import { QUINCENA_DAYS, type PayrollLine, type PayrollRates } from "@/lib/payroll";
import { usePayrollEmployees } from "@/lib/payrollQueries";
import { cn, formatMoney } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";

export const CARD = "bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5";
export const ICON_BUTTON =
  "min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-expresso/40 transition-colors";

/** "YYYY-MM-DD" → a Date at local midnight (never UTC, which shifts the day). */
function parseDay(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function useDates() {
  const { lang } = useLanguage();
  const day = (iso: string) =>
    parseDay(iso).toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" });
  return {
    day,
    shortDay: (iso: string) => parseDay(iso).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" }),
    /** "1–15 ene 2027" / "Jan 1–15, 2027" */
    range: (start: string, end: string) =>
      new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" }).formatRange(parseDay(start), parseDay(end)),
  };
}

/** "1 día" / "4 días" */
export function useDays() {
  const t = useT();
  return (n: number) => t(n === 1 ? "payroll.day1" : "payroll.daysN", { n });
}

export function Empty({ children, error }: { children: React.ReactNode; error?: boolean }) {
  return (
    <div className={cn(CARD, "p-12 text-center text-sm", error ? "text-destructive" : "text-expresso/60")}>{children}</div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <Label className="block space-y-1">
        <span className="block">{label}</span>
        {children}
      </Label>
      {hint && <p className="mt-1 text-xs text-expresso/60">{hint}</p>}
    </div>
  );
}

/** Every figure behind one employee's pay, line by line. */
export function Breakdown({
  line,
  rates,
  start,
  end,
  payslip,
}: {
  line: PayrollLine;
  rates: PayrollRates;
  /** The run's period. */
  start: string;
  end: string;
  payslip?: boolean;
}) {
  const t = useT();
  const { day } = useDates();
  const employee = usePayrollEmployees().data?.find((e) => e.id === line.employee_id);
  const short = line.paid_days < QUINCENA_DAYS;
  const { lang } = useLanguage();
  const pct = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 3 });
  // Income tax can be negative: a refund of what the first quincena over-withheld.
  const minus = (n: number) => (n === 0 ? "" : n > 0 ? "−" : "+") + formatMoney(Math.abs(n));
  const noted = (label: string, note: string | null) => (note ? `${label}: ${note}` : label);
  const cost = line.gross + line.subsidy + line.employer_charges + line.ins + line.aguinaldo;
  return (
    <div className="text-sm">
      {short && employee && employee.start_date > start && (
        <Notice>{t("payroll.startedMidPeriod", { date: day(employee.start_date) })}</Notice>
      )}
      {short && employee?.end_date && employee.end_date < end && (
        <Notice>{t("payroll.leftMidPeriod", { date: day(employee.end_date) })}</Notice>
      )}
      <dl>
        {employee && <Row label={t("payroll.startDate")} value={day(employee.start_date)} />}
        <Row label={t("payroll.dailyPay", { amount: formatMoney(line.monthly_salary) })} value={formatMoney(line.monthly_salary / 30)} />
        <Row label={t("payroll.basePay", { n: line.paid_days, total: QUINCENA_DAYS })} value={formatMoney(line.base_pay)} />
        {line.overtime_pay > 0 && <Row label={t("payroll.overtime", { n: line.overtime_hours })} value={formatMoney(line.overtime_pay)} />}
        {line.holiday_pay > 0 && <Row label={t("payroll.holidayPay", { n: line.holiday_days })} value={formatMoney(line.holiday_pay)} />}
        {line.other_income > 0 && (
          <Row label={noted(t("payroll.otherIncomeLabel"), line.other_income_note)} value={formatMoney(line.other_income)} />
        )}
        <Row label={t("payroll.gross")} value={formatMoney(line.gross)} total />
        {line.subsidy > 0 && <Row label={t("payroll.subsidy")} value={formatMoney(line.subsidy)} />}
        <Row label={t("payroll.ccss", { pct: pct(rates.employee_pct) })} value={minus(line.ccss)} />
        <Row label={t("payroll.incomeTax")} value={minus(line.income_tax)} />
        {line.other_deductions > 0 && (
          <Row label={noted(t("payroll.otherDeductionsLabel"), line.other_deductions_note)} value={minus(line.other_deductions)} />
        )}
        <Row label={t("payroll.net")} value={formatMoney(line.net)} total />
        {!payslip && (
          <>
            <Row label={t("payroll.employerCharges", { pct: pct(rates.employer_pct) })} value={formatMoney(line.employer_charges)} />
            {line.ins > 0 && <Row label={t("payroll.ins", { pct: pct(rates.ins_pct) })} value={formatMoney(line.ins)} />}
            <Row label={t("payroll.aguinaldoSetAside")} value={formatMoney(line.aguinaldo)} />
            <Row label={t("payroll.employeeCost")} value={formatMoney(cost)} total />
          </>
        )}
      </dl>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 py-1.5 font-medium text-expresso">
      <Info className="w-4 h-4 shrink-0 mt-0.5 text-warm-roast" />
      {children}
    </p>
  );
}

function Row({ label, value, total }: { label: string; value: string; total?: boolean }) {
  return (
    <div
      className={cn(
        "flex justify-between gap-3 py-1.5",
        total ? "font-bold text-expresso border-t border-warm-roast/20 mb-2" : "text-expresso/70"
      )}
    >
      <dt className="min-w-0 break-words">{label}</dt>
      <dd className="tabular-nums whitespace-nowrap">{value}</dd>
    </div>
  );
}
