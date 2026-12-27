"use client";

import { useState } from "react";
import { Edit2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { useStaffProfiles } from "@/lib/hooks";
import { useDeleteEmployee, usePayrollEmployees, usePayrollRuns, useSaveEmployee, useTimeOff } from "@/lib/payrollQueries";
import { aguinaldo, vacationBalance, type PayrollEmployee } from "@/lib/payroll";
import { cn, formatMoney } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../../_components/Skeletons";
import { CARD, Empty, Field, ICON_BUTTON, useDates, useDays } from "./shared";

export function EmployeesTab({ today }: { today: string }) {
  const t = useT();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { day } = useDates();
  const days = useDays();
  const { data: employees, isError } = usePayrollEmployees();
  const { data: timeOff } = useTimeOff();
  const { data: runs } = usePayrollRuns();
  const deleteMut = useDeleteEmployee();
  const [editing, setEditing] = useState<PayrollEmployee | "new" | null>(null);

  if (isError) return <Empty error>{t("payroll.loadFailed")}</Empty>;
  if (!employees || !timeOff || !runs) return <CardListSkeleton rows={3} />;

  const year = today.slice(0, 4);

  const handleDelete = async (e: PayrollEmployee) => {
    if (runs.some((r) => r.lines.some((l) => l.employee_id === e.id))) {
      return toast(t("payroll.employeeInUse", { name: e.name }));
    }
    if (!(await confirmDialog(t("payroll.deleteEmployeeConfirm", { name: e.name })))) return;
    deleteMut.mutate(e.id, { onError: () => toast(t("payroll.failedToDelete")) });
  };

  return (
    <div className="space-y-4">
      <Button onClick={() => setEditing("new")} leftIcon={<Plus className="w-4 h-4" />}>
        {t("payroll.addEmployee")}
      </Button>
      {employees.length === 0 && <Empty>{t("payroll.noEmployees")}</Empty>}
      {employees.map((e) => {
        const vacation = vacationBalance(e, timeOff, today);
        const bonus = aguinaldo(e.id, runs, today);
        const others = timeOff.filter((o) => o.employee_id === e.id && o.type !== "vacation" && o.start_date.startsWith(year));
        const byType = Object.entries(
          others.reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.type]: (acc[o.type] ?? 0) + o.days }), {})
        );
        return (
          <section key={e.id} className={cn(CARD, "p-4 sm:p-6 space-y-4")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-bold text-expresso">{e.name}</h3>
                <p className="text-sm text-expresso/60 mt-0.5">
                  {[e.position, t("payroll.perMonth", { amount: formatMoney(e.monthly_salary) })].filter(Boolean).join(" · ")}
                </p>
                {e.end_date && e.end_date < today && (
                  <p className="text-sm text-coffee-fruit mt-0.5">{t("payroll.inactive", { date: day(e.end_date) })}</p>
                )}
              </div>
              <div className="flex shrink-0">
                <button onClick={() => setEditing(e)} aria-label={t("common.edit")} className={cn(ICON_BUTTON, "hover:text-coffee-fruit")}>
                  <Edit2 className="w-4 h-4" />
                </button>
                <button onClick={() => handleDelete(e)} aria-label={t("common.delete")} className={cn(ICON_BUTTON, "hover:text-destructive")}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <Balance
                label={t("payroll.vacation")}
                value={days(vacation.available)}
                note={t("payroll.vacationDetail", vacation)}
              />
              <Balance
                label={t("payroll.otherDaysOff", { year })}
                value={days(byType.reduce((s, [, n]) => s + n, 0))}
                note={byType.map(([type, n]) => `${t(`payroll.types.${type}`)}: ${n}`).join(" · ")}
              />
              <Balance
                label={t("payroll.aguinaldo")}
                value={formatMoney(bonus.amount)}
                note={t("payroll.aguinaldoDetail", { year: bonus.year })}
              />
            </div>
          </section>
        );
      })}
      {editing && (
        <EmployeeForm
          employee={editing === "new" ? null : editing}
          linked={employees.filter((e) => e !== editing).map((e) => e.user_id)}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Balance({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl bg-muted/60 p-3 sm:p-4">
      <p className="text-xs font-medium text-expresso/60">{label}</p>
      <p className="text-lg font-bold text-expresso mt-1">{value}</p>
      <p className="text-xs text-expresso/60 mt-0.5">{note}</p>
    </div>
  );
}

function EmployeeForm({
  employee,
  linked,
  today,
  onClose,
}: {
  employee: PayrollEmployee | null;
  /** Accounts other employees already have. */
  linked: (string | null)[];
  today: string;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const saveMut = useSaveEmployee();
  const { data: accounts = [] } = useStaffProfiles();
  const [userId, setUserId] = useState(employee?.user_id ?? "");
  const [form, setForm] = useState({
    name: employee?.name ?? "",
    position: employee?.position ?? "",
    salary: employee ? String(employee.monthly_salary) : "",
    start: employee?.start_date ?? today,
    end: employee?.end_date ?? "",
    children: String(employee?.children ?? 0),
    spouse: employee?.spouse_credit ?? false,
    notes: employee?.notes ?? "",
  });
  const set = (k: "name" | "position" | "salary" | "start" | "end" | "children" | "notes") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: e.target.value });
  const salary = parseFloat(form.salary);
  const children = Number(form.children || 0);
  const valid =
    !!form.name.trim() && salary > 0 && !!form.start && (!form.end || form.end >= form.start) && Number.isInteger(children) && children >= 0;

  const handleSave = () =>
    saveMut.mutate(
      {
        id: employee?.id,
        user_id: userId || null,
        name: form.name.trim(),
        position: form.position.trim() || null,
        monthly_salary: salary,
        start_date: form.start,
        end_date: form.end || null,
        children,
        spouse_credit: form.spouse,
        notes: form.notes.trim() || null,
      },
      { onSuccess: onClose, onError: () => toast(t("payroll.failedToSave")) }
    );

  return (
    <Modal
      onClose={onClose}
      title={t(employee ? "payroll.editEmployee" : "payroll.addEmployee")}
      size="lg"
      footer={
        <Button onClick={handleSave} disabled={!valid} isLoading={saveMut.isPending} leftIcon={<Save className="w-4 h-4" />} className="w-full">
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label={t("payroll.name")}><Input value={form.name} onChange={set("name")} /></Field>
        <Field label={t("payroll.position")}><Input value={form.position} onChange={set("position")} /></Field>
        <div className="sm:col-span-2">
          <Field label={t("payroll.account")} hint={t("payroll.accountHint")}>
            <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t("payroll.noAccount")}</option>
              {accounts.filter((a) => !linked.includes(a.id)).map((a) => (
                <option key={a.id} value={a.id}>{[a.first_name, a.last_name].filter(Boolean).join(" ")}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={t("payroll.monthlySalary")}>
            <Input type="number" inputMode="decimal" min={0} step="any" value={form.salary} onChange={set("salary")} />
          </Field>
        </div>
        <Field label={t("payroll.startDate")}><Input type="date" value={form.start} onChange={set("start")} /></Field>
        <Field label={t("payroll.endDate")} hint={t("payroll.endDateHint")}>
          <Input type="date" min={form.start} value={form.end} onChange={set("end")} />
        </Field>
        <Field label={t("payroll.children")}>
          <Input type="number" inputMode="numeric" min={0} step={1} value={form.children} onChange={set("children")} />
        </Field>
        <label className="flex items-center gap-2 min-h-[44px] sm:mt-5 cursor-pointer text-sm font-medium text-expresso/80">
          <Checkbox checked={form.spouse} onChange={(e) => setForm({ ...form, spouse: e.target.checked })} />
          {t("payroll.spouse")}
        </label>
        <div className="sm:col-span-2">
          <Field label={t("payroll.notes")}><Input value={form.notes} onChange={set("notes")} /></Field>
        </div>
      </div>
    </Modal>
  );
}
