import { describe, expect, it } from "vitest";
import {
  NO_EXTRAS,
  aguinaldo,
  holidays,
  monthlyIncomeTax,
  payrollLine,
  periodDates,
  ratesFor,
  runTotals,
  vacationBalance,
  workingDays,
  type PayrollEmployee,
  type PayrollRates,
  type PayrollRun,
  type TimeOff,
  type TimeOffType,
} from "./payroll";

const RATES: PayrollRates = {
  id: "r", valid_from: "2027-01-01", employee_pct: 10.83, employer_pct: 26.83, ins_pct: 0,
  tax_brackets: [{ over: 923000, pct: 10 }, { over: 1354000, pct: 15 }, { over: 2377000, pct: 20 }, { over: 4753000, pct: 25 }],
  child_credit: 1720, spouse_credit: 2600,
};
const emp = (o: Partial<PayrollEmployee> = {}): PayrollEmployee => ({
  id: "e", user_id: null, name: "Prueba", position: null, start_date: "2026-01-01", end_date: null,
  monthly_salary: 600000, children: 0, spouse_credit: false, notes: null, ...o,
});
const off = (type: TimeOffType, start_date: string, end_date: string, days = 0): TimeOff =>
  ({ id: "o", employee_id: "e", type, start_date, end_date, days, notes: null });
const line = (o: Partial<Parameters<typeof payrollLine>[0]> = {}) =>
  payrollLine({ employee: emp(), start: "2027-01-01", end: "2027-01-15", timeOff: [], rates: RATES, extras: NO_EXTRAS, ...o });

describe("calendar", () => {
  it("builds the periods, February included", () => {
    expect(periodDates("2027-02", "second")).toEqual({ start: "2027-02-16", end: "2027-02-28" });
    expect(periodDates("2028-02", "first")).toEqual({ start: "2028-02-01", end: "2028-02-15" });
  });
  it("matches the MTSS holiday calendar for 2027", () => {
    expect(holidays(2027)).toEqual([
      "2027-01-01", "2027-03-25", "2027-03-26", "2027-04-11", "2027-05-01", "2027-07-25",
      "2027-08-02", "2027-08-15", "2027-08-31", "2027-09-15", "2027-12-01", "2027-12-25",
    ]);
  });
  it("counts Monday to Saturday without holidays", () => {
    expect(workingDays("2027-01-04", "2027-01-10")).toBe(6);
    expect(workingDays("2027-03-22", "2027-03-28")).toBe(4); // Semana Santa
  });
});

describe("rates", () => {
  it("uses the newest rate already in force", () => {
    const old = { ...RATES, id: "old", valid_from: "2026-01-01" };
    expect(ratesFor([RATES, old], "2026-12-16")?.id).toBe("old");
    expect(ratesFor([old, RATES], "2027-01-01")?.id).toBe("r");
    expect(ratesFor([RATES], "2026-12-31")).toBeNull();
  });
  it("taxes only the part above each bracket, minus credits", () => {
    const none = { children: 0, spouse_credit: false };
    expect(monthlyIncomeTax(923000, RATES, none)).toBe(0);
    // 431,000 × 10% + 146,000 × 15%
    expect(monthlyIncomeTax(1500000, RATES, none)).toBeCloseTo(65000);
    expect(monthlyIncomeTax(1500000, RATES, { children: 2, spouse_credit: true })).toBeCloseTo(65000 - 3440 - 2600);
    expect(monthlyIncomeTax(925000, RATES, { children: 1, spouse_credit: false })).toBe(0);
  });
});

describe("payrollLine", () => {
  it("pays half the salary per quincena", () => {
    const q = line();
    expect(q).toMatchObject({ paid_days: 15, base_pay: 300000, gross: 300000, ccss: 32490, income_tax: 0, net: 267510 });
    expect(q).toMatchObject({ employer_charges: 80490, aguinaldo: 25000 });
    expect(line({ start: "2027-02-16", end: "2027-02-28" }).base_pay).toBe(300000);
    expect(line({ start: "2027-01-16", end: "2027-01-31" }).base_pay).toBe(300000);
  });
  it("adds overtime at time and a half and a worked holiday once more", () => {
    const l = line({ extras: { ...NO_EXTRAS, overtimeHours: 4, holidayDays: 1, otherIncome: 5000, otherDeductions: 10000 } });
    expect(l).toMatchObject({ overtime_pay: 15000, holiday_pay: 20000, gross: 340000, ccss: 36822, net: 293178 });
  });
  it("keeps vacation and paid leave at full pay", () => {
    expect(line({ timeOff: [off("vacation", "2027-01-04", "2027-01-09"), off("paid_leave", "2027-01-12", "2027-01-12")] }).base_pay).toBe(300000);
  });
  it("takes unpaid days off", () => {
    expect(line({ timeOff: [off("unpaid_leave", "2027-01-05", "2027-01-06")] })).toMatchObject({ paid_days: 13, base_pay: 260000 });
  });
  it("covers half of the first three days of a CCSS leave, outside the salary", () => {
    const l = line({ timeOff: [off("sick_ccss", "2027-01-04", "2027-01-08")] });
    expect(l).toMatchObject({ paid_days: 10, gross: 200000, subsidy: 30000, ccss: 21660, net: 208340 });
  });
  it("counts those three days from the start of the leave, not of the period", () => {
    const l = line({ start: "2027-01-16", end: "2027-01-31", timeOff: [off("sick_ccss", "2027-01-14", "2027-01-18")] });
    expect(l).toMatchObject({ paid_days: 12, subsidy: 10000 });
  });
  it("leaves work injuries to the INS", () => {
    expect(line({ timeOff: [off("sick_ins", "2027-01-04", "2027-01-05")] })).toMatchObject({ paid_days: 13, subsidy: 0 });
  });
  it("never pays an absent period nor drops a worked day in short or long months", () => {
    const feb = { start: "2027-02-16", end: "2027-02-28" };
    expect(line({ ...feb, timeOff: [off("unpaid_leave", "2027-02-01", "2027-03-05")] }).paid_days).toBe(0);
    expect(line({ ...feb, timeOff: [off("unpaid_leave", "2027-02-17", "2027-02-28")] }).paid_days).toBe(1);
    const jan = { start: "2027-01-16", end: "2027-01-31" };
    expect(line({ ...jan, timeOff: [off("unpaid_leave", "2027-01-16", "2027-01-30")] }).paid_days).toBe(1);
  });
  it("prorates who starts or leaves mid-period", () => {
    expect(line({ employee: emp({ start_date: "2027-01-11" }) }).paid_days).toBe(5);
    expect(line({ employee: emp({ end_date: "2027-01-04" }) }).paid_days).toBe(4);
  });
  it("withholds the month's tax between the two quincenas, overtime included", () => {
    const employee = emp({ monthly_salary: 1500000 });
    expect(line({ employee }).income_tax).toBe(32500);
    const q1 = line({ employee, extras: { ...NO_EXTRAS, overtimeHours: 40 } });
    const q2 = line({ employee, start: "2027-01-16", end: "2027-01-31", earlier: q1 });
    expect(q1.income_tax + q2.income_tax).toBe(Math.round(monthlyIncomeTax(q1.gross + q2.gross, RATES, employee)));
  });
  it("adds up the run", () => {
    const l = line({ rates: { ...RATES, ins_pct: 2 } });
    expect(runTotals([l, l])).toEqual({
      net: 535020, withheld: 64980, employerCharges: 172980, aguinaldo: 50000, totalCost: 822980,
    });
  });
});

describe("balances", () => {
  it("earns a vacation day per full month and takes off what was used", () => {
    const e = emp({ start_date: "2026-03-10" });
    expect(vacationBalance(e, [], "2026-04-08").earned).toBe(0);
    expect(vacationBalance(e, [], "2026-04-09").earned).toBe(1);
    expect(vacationBalance(e, [off("vacation", "2026-12-01", "2026-12-04", 3), off("paid_leave", "2026-12-07", "2026-12-07", 1)], "2027-03-09"))
      .toEqual({ earned: 12, used: 3, available: 9 });
    expect(vacationBalance(emp({ start_date: "2026-01-31" }), [], "2026-02-27").earned).toBe(1);
    expect(vacationBalance({ ...e, end_date: "2026-06-09" }, [], "2027-03-09").earned).toBe(3);
  });
  it("splits the aguinaldo year on December 1 and shows the closed one until it is due", () => {
    const run = (period_start: string, period_end: string, gross: number) =>
      ({ period_start, period_end, lines: [{ employee_id: "e", gross }] }) as PayrollRun;
    const runs = [run("2026-11-16", "2026-11-30", 120000), run("2026-12-01", "2026-12-15", 240000)];
    expect(aguinaldo("e", runs, "2026-12-20")).toEqual({ year: 2026, amount: 10000 });
    expect(aguinaldo("e", runs, "2026-12-21")).toEqual({ year: 2027, amount: 20000 });
  });
});
