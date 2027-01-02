// Payroll math for Costa Rica: monthly salary paid by quincena. Pure functions:
// no network, no clock. The rates come from payroll_rates (editable, dated).

export type TimeOffType = "vacation" | "paid_leave" | "unpaid_leave" | "sick_ccss" | "sick_ins";

export type PayrollEmployee = {
  id: string;
  /** Their POS account, so they see their own days off. */
  user_id: string | null;
  name: string;
  position: string | null;
  start_date: string;
  end_date: string | null;
  monthly_salary: number;
  children: number;
  spouse_credit: boolean;
  notes: string | null;
};

export type TimeOff = {
  id: string;
  employee_id: string;
  type: TimeOffType;
  start_date: string;
  end_date: string;
  days: number;
  notes: string | null;
};

/** Asked for from the team area; approving it turns it into a TimeOff. */
export type TimeOffRequest = {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  note: string | null;
  person: { first_name: string | null; last_name: string | null } | null;
};

export type TaxBracket = { over: number; pct: number };

export type PayrollRates = {
  id: string;
  valid_from: string;
  employee_pct: number;
  employer_pct: number;
  ins_pct: number;
  tax_brackets: TaxBracket[];
  child_credit: number;
  spouse_credit: number;
};

export type PayrollLine = {
  employee_id: string;
  employee_name: string;
  monthly_salary: number;
  paid_days: number;
  base_pay: number;
  overtime_hours: number;
  overtime_pay: number;
  holiday_days: number;
  holiday_pay: number;
  other_income: number;
  other_income_note: string | null;
  gross: number;
  subsidy: number;
  ccss: number;
  income_tax: number;
  other_deductions: number;
  other_deductions_note: string | null;
  net: number;
  employer_charges: number;
  ins: number;
  aguinaldo: number;
};

export type PayrollRun = {
  id: string;
  period_start: string;
  period_end: string;
  rates: PayrollRates;
  paid_on: string | null;
  lines: PayrollLine[];
};

/** What is typed by hand for one employee in one run. */
export type LineExtras = {
  overtimeHours: number;
  holidayDays: number;
  otherIncome: number;
  otherIncomeNote: string;
  otherDeductions: number;
  otherDeductionsNote: string;
};

export const NO_EXTRAS: LineExtras = {
  overtimeHours: 0,
  holidayDays: 0,
  otherIncome: 0,
  otherIncomeNote: "",
  otherDeductions: 0,
  otherDeductionsNote: "",
};

// ─── Dates ("YYYY-MM-DD", compared as text) ────────────────────────

const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(iso + "T00:00:00Z");
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Calendar days from a to b, both included. */
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY_MS) + 1;

function eachDay(a: string, b: string): string[] {
  const out: string[] = [];
  for (let ms = toMs(a); ms <= toMs(b); ms += DAY_MS) out.push(toIso(ms));
  return out;
}

export type PeriodPart = "first" | "second";

export function periodDates(month: string, part: PeriodPart): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${month}-${part === "second" ? "16" : "01"}`,
    end: `${month}-${part === "first" ? "15" : last}`,
  };
}

/** Costa Rica's holidays (Código de Trabajo, art. 148), none moved. */
export function holidays(year: number): string[] {
  // Easter Sunday, anonymous Gregorian algorithm.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - (b >> 2) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * (c >> 2) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
  return [
    ...["01-01", "04-11", "05-01", "07-25", "08-02", "08-15", "08-31", "09-15", "12-01", "12-25"].map((d) => `${year}-${d}`),
    toIso(easter - 3 * DAY_MS),
    toIso(easter - 2 * DAY_MS),
  ].sort();
}

export function holidaysIn(start: string, end: string): string[] {
  const years = [...new Set([start, end].map((d) => Number(d.slice(0, 4))))];
  return years.flatMap(holidays).filter((d) => d >= start && d <= end);
}

/** Working days in a range: Monday to Saturday, holidays out. */
export function workingDays(start: string, end: string): number {
  const off = new Set(holidaysIn(start, end));
  return eachDay(start, end).filter((d) => new Date(toMs(d)).getUTCDay() !== 0 && !off.has(d)).length;
}

// ─── Rates and tax ─────────────────────────────────────────────────

export function ratesFor(rates: PayrollRates[], day: string): PayrollRates | null {
  return rates
    .filter((r) => r.valid_from <= day)
    .reduce<PayrollRates | null>((best, r) => (!best || r.valid_from > best.valid_from ? r : best), null);
}

/** Income tax on one month's salary, credits already taken off. */
export function monthlyIncomeTax(
  gross: number,
  rates: PayrollRates,
  family: { children: number; spouse_credit: boolean }
): number {
  const b = [...rates.tax_brackets].sort((x, y) => x.over - y.over);
  const tax = b.reduce((sum, { over, pct }, i) => {
    const top = Math.min(gross, b[i + 1]?.over ?? Infinity);
    return sum + (Math.max(0, top - over) * pct) / 100;
  }, 0);
  const credits = family.children * rates.child_credit + (family.spouse_credit ? rates.spouse_credit : 0);
  return Math.max(0, tax - credits);
}

// ─── One employee in one run ───────────────────────────────────────

/** A month is 30 days and a quincena 15, whatever the calendar says. */
export const QUINCENA_DAYS = 15;

/** Employed at some point of the period. */
export const worksIn = (e: Pick<PayrollEmployee, "start_date" | "end_date">, start: string, end: string) =>
  e.start_date <= end && (!e.end_date || e.end_date >= start);

export function payrollLine({
  employee,
  start,
  end,
  timeOff,
  rates,
  earlier,
  extras,
}: {
  employee: PayrollEmployee;
  start: string;
  end: string;
  /** This employee's days off (any date). */
  timeOff: TimeOff[];
  rates: PayrollRates;
  /** This employee's line in the first half of the same month, if any. */
  earlier?: Pick<PayrollLine, "gross" | "income_tax">;
  extras: LineExtras;
}): PayrollLine {
  const daily = employee.monthly_salary / 30;

  const from = employee.start_date > start ? employee.start_date : start;
  const to = employee.end_date && employee.end_date < end ? employee.end_date : end;
  const employed = eachDay(from, to);
  const fullPeriod = from === start && to === end;

  let absent = 0;
  let subsidyDays = 0;
  for (const day of employed) {
    const off = timeOff.find((o) => o.start_date <= day && o.end_date >= day);
    if (!off || off.type === "vacation" || off.type === "paid_leave") continue;
    absent++;
    // The employer covers half of the first three days of a CCSS sick leave;
    // from the fourth the CCSS pays. The INS pays work injuries from day one.
    if (off.type === "sick_ccss" && daysBetween(off.start_date, day) <= 3) subsidyDays++;
  }

  // Few absences: take them off the 15. Mostly absent: pay the days worked,
  // so a 28- or 31-day month never pays an absent day or drops a worked one.
  const cap = fullPeriod ? QUINCENA_DAYS : Math.min(QUINCENA_DAYS, employed.length);
  const worked = employed.length - absent;
  const paidDays = Math.max(0, absent <= employed.length / 2 ? cap - absent : Math.min(cap, worked));

  const base_pay = Math.round(daily * paidDays);
  const overtime_pay = Math.round((daily / 8) * 1.5 * extras.overtimeHours);
  // The salary already pays the holiday once; working it adds the second.
  const holiday_pay = Math.round(daily * extras.holidayDays);
  const other_income = Math.round(extras.otherIncome);
  const gross = base_pay + overtime_pay + holiday_pay + other_income;
  const subsidy = Math.round(daily * 0.5 * subsidyDays);
  const ccss = Math.round((gross * rates.employee_pct) / 100);

  // The tax is monthly. First half: half the tax of a month like this one.
  // Second half: the month's real tax minus what was withheld,
  // negative when the first half (say, a lot of overtime) withheld too much.
  const income_tax =
    start.endsWith("-01")
      ? Math.round(monthlyIncomeTax(gross * 2, rates, employee) / 2)
      : Math.round(monthlyIncomeTax(gross + (earlier?.gross ?? 0), rates, employee)) - (earlier?.income_tax ?? 0);
  const other_deductions = Math.round(extras.otherDeductions);

  return {
    employee_id: employee.id,
    employee_name: employee.name,
    monthly_salary: employee.monthly_salary,
    paid_days: paidDays,
    base_pay,
    overtime_hours: extras.overtimeHours,
    overtime_pay,
    holiday_days: extras.holidayDays,
    holiday_pay,
    other_income,
    other_income_note: extras.otherIncomeNote.trim() || null,
    gross,
    subsidy,
    ccss,
    income_tax,
    other_deductions,
    other_deductions_note: extras.otherDeductionsNote.trim() || null,
    net: gross + subsidy - ccss - income_tax - other_deductions,
    employer_charges: Math.round((gross * rates.employer_pct) / 100),
    ins: Math.round((gross * rates.ins_pct) / 100),
    aguinaldo: Math.round(gross / 12),
  };
}

export function runTotals(lines: PayrollLine[]) {
  const sum = (k: "net" | "gross" | "subsidy" | "ccss" | "income_tax" | "employer_charges" | "ins" | "aguinaldo") =>
    lines.reduce((s, l) => s + l[k], 0);
  return {
    net: sum("net"),
    withheld: sum("ccss") + sum("income_tax"),
    employerCharges: sum("employer_charges") + sum("ins"),
    aguinaldo: sum("aguinaldo"),
    /** What the payroll really costs: salaries, charges and the aguinaldo set aside. */
    totalCost: sum("gross") + sum("subsidy") + sum("employer_charges") + sum("ins") + sum("aguinaldo"),
  };
}

// ─── Balances ──────────────────────────────────────────────────────

/** Whole months from start to `day`, the anniversary day included. */
function fullMonths(start: string, day: string): number {
  const [y1, m1, d1] = start.split("-").map(Number);
  // The day after the last one worked, so Jan 1 to Jan 31 is a full month.
  const [y2, m2, d2] = toIso(toMs(day) + DAY_MS).split("-").map(Number);
  // Hired on the 31st: a shorter month completes on its last day.
  const lastDay = new Date(Date.UTC(y2, m2, 0)).getUTCDate();
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < Math.min(d1, lastDay) ? 1 : 0));
}

/** Vacation in working days: one per month worked (two weeks a year). */
export function vacationBalance(employee: PayrollEmployee, timeOff: TimeOff[], today: string) {
  const until = employee.end_date && employee.end_date < today ? employee.end_date : today;
  const earned = until < employee.start_date ? 0 : fullMonths(employee.start_date, until);
  const used = timeOff
    .filter((o) => o.employee_id === employee.id && o.type === "vacation")
    .reduce((s, o) => s + o.days, 0);
  return { earned, used, available: earned - used };
}

/**
 * Aguinaldo: a twelfth of the salaries from December 1 to November 30, due
 * by December 20. Until that day the year that just closed is the one shown.
 */
export function aguinaldo(employeeId: string, runs: PayrollRun[], today: string) {
  const year = Number(today.slice(0, 4)) + (today.slice(5) > "12-20" ? 1 : 0);
  const from = `${year - 1}-12-01`;
  const to = `${year}-11-30`;
  const gross = runs
    .filter((r) => r.period_start >= from && r.period_end <= to)
    .flatMap((r) => r.lines)
    .filter((l) => l.employee_id === employeeId)
    .reduce((s, l) => s + l.gross, 0);
  return { year, amount: Math.round(gross / 12) };
}
