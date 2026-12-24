"use client";

import { useState } from "react";
import { Edit2, Info, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Pagination } from "@/components/ui/Pagination";
import { Select } from "@/components/ui/Select";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { useDeleteTimeOff, usePayrollEmployees, usePayrollRuns, useSaveTimeOff, useTimeOff } from "@/lib/payrollQueries";
import { workingDays, worksIn, type PayrollEmployee, type TimeOff, type TimeOffType } from "@/lib/payroll";
import { usePagination } from "@/lib/usePagination";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../../_components/Skeletons";
import { CARD, Empty, Field, ICON_BUTTON, useDates, useDays } from "./shared";

const TYPES: TimeOffType[] = ["vacation", "paid_leave", "unpaid_leave", "sick_ccss", "sick_ins"];

export function TimeOffTab({ today }: { today: string }) {
  const t = useT();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { range } = useDates();
  const days = useDays();
  const { data: employees } = usePayrollEmployees();
  const { data: timeOff, isError } = useTimeOff();
  const deleteMut = useDeleteTimeOff();
  const pages = usePagination(timeOff ?? []);
  const [editing, setEditing] = useState<TimeOff | "new" | null>(null);

  if (isError) return <Empty error>{t("payroll.loadFailed")}</Empty>;
  if (!timeOff || !employees) return <CardListSkeleton rows={3} />;

  const names = new Map(employees.map((e) => [e.id, e.name]));

  const handleDelete = async (o: TimeOff) => {
    if (!(await confirmDialog(t("payroll.deleteTimeOffConfirm")))) return;
    deleteMut.mutate(o.id, { onError: () => toast(t("payroll.failedToDelete")) });
  };

  return (
    <div className="space-y-4">
      <Button onClick={() => setEditing("new")} disabled={employees.length === 0} leftIcon={<Plus className="w-4 h-4" />}>
        {t("payroll.addTimeOff")}
      </Button>
      {timeOff.length === 0 ? (
        <Empty>{t(employees.length === 0 ? "payroll.addEmployeeFirst" : "payroll.noTimeOff")}</Empty>
      ) : (
        <div className={cn(CARD, "divide-y divide-warm-roast/10")}>
          {pages.pageRows.map((o) => (
            <div key={o.id} className="flex items-center justify-between gap-3 p-3 sm:p-4">
              <div className="min-w-0">
                <p className="font-medium text-expresso">{names.get(o.employee_id)}</p>
                <p className="text-sm text-expresso/60 mt-0.5">
                  {t(`payroll.types.${o.type}`)} · {range(o.start_date, o.end_date)} · {days(o.days)}
                </p>
                {o.notes && <p className="text-xs text-expresso/60 mt-0.5">{o.notes}</p>}
              </div>
              <div className="flex shrink-0">
                <button onClick={() => setEditing(o)} aria-label={t("common.edit")} className={cn(ICON_BUTTON, "hover:text-coffee-fruit")}>
                  <Edit2 className="w-4 h-4" />
                </button>
                <button onClick={() => handleDelete(o)} aria-label={t("common.delete")} className={cn(ICON_BUTTON, "hover:text-destructive")}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
          <Pagination {...pages} />
        </div>
      )}
      {editing && (
        <TimeOffForm
          entry={editing === "new" ? null : editing}
          employees={employees}
          all={timeOff}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function TimeOffForm({
  entry,
  employees,
  all,
  today,
  onClose,
}: {
  entry: TimeOff | null;
  employees: PayrollEmployee[];
  all: TimeOff[];
  today: string;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { data: runs = [] } = usePayrollRuns();
  const saveMut = useSaveTimeOff();
  const choices = employees.filter((e) => e.id === entry?.employee_id || worksIn(e, today, today) || e.start_date > today);
  const [employeeId, setEmployeeId] = useState(entry?.employee_id ?? choices[0]?.id ?? "");
  const [type, setType] = useState<TimeOffType>(entry?.type ?? "vacation");
  const [start, setStart] = useState(entry?.start_date ?? today);
  const [end, setEnd] = useState(entry?.end_date ?? today);
  const [notes, setNotes] = useState(entry?.notes ?? "");
  // Typed by hand only when it differs from the count; new dates count again.
  const [daysText, setDaysText] = useState<string | null>(entry ? String(entry.days) : null);

  const validDates = !!start && !!end && end >= start;
  const counted = validDates ? workingDays(start, end) : 0;
  const days = type === "vacation" && daysText !== null ? parseFloat(daysText) : counted;
  const valid = !!employeeId && validDates && days >= 0;
  const inRun = validDates && runs.some((r) => r.period_start <= end && r.period_end >= start && r.lines.some((l) => l.employee_id === employeeId));

  const handleSave = () => {
    if (all.some((o) => o.id !== entry?.id && o.employee_id === employeeId && o.start_date <= end && o.end_date >= start)) {
      return toast(t("payroll.timeOffOverlap", { name: employees.find((e) => e.id === employeeId)?.name ?? "" }));
    }
    saveMut.mutate(
      { id: entry?.id, employee_id: employeeId, type, start_date: start, end_date: end, days, notes: notes.trim() || null },
      { onSuccess: onClose, onError: () => toast(t("payroll.failedToSave")) }
    );
  };

  return (
    <Modal
      onClose={onClose}
      title={t(entry ? "payroll.editTimeOff" : "payroll.addTimeOff")}
      size="lg"
      footer={
        <Button onClick={handleSave} disabled={!valid} isLoading={saveMut.isPending} leftIcon={<Save className="w-4 h-4" />} className="w-full">
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label={t("payroll.employee")}>
          <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            {choices.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </Field>
        <Field label={t("payroll.type")}>
          <Select value={type} onChange={(e) => setType(e.target.value as TimeOffType)}>
            {TYPES.map((x) => <option key={x} value={x}>{t(`payroll.types.${x}`)}</option>)}
          </Select>
        </Field>
        <p className="sm:col-span-2 text-sm text-expresso/60">{t(`payroll.typeHints.${type}`)}</p>
        <Field label={t("payroll.from")}>
          <Input
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (e.target.value > end) setEnd(e.target.value);
              setDaysText(null);
            }}
          />
        </Field>
        <Field label={t("payroll.until")}>
          <Input type="date" min={start} value={end} onChange={(e) => { setEnd(e.target.value); setDaysText(null); }} />
        </Field>
        {type === "vacation" && (
          <div className="sm:col-span-2">
            <Field label={t("payroll.vacationDays")} hint={t("payroll.vacationDaysHint")}>
              <Input type="number" inputMode="decimal" min={0} step="0.5" value={daysText ?? String(counted)} onChange={(e) => setDaysText(e.target.value)} />
            </Field>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label={t("payroll.notes")}><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </div>
        {inRun && (
          <p className="sm:col-span-2 flex items-start gap-2 rounded-2xl border border-warm-roast/20 bg-warm-roast/5 px-4 py-3 text-sm text-expresso/80">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-warm-roast" />
            {t("payroll.timeOffInRun")}
          </p>
        )}
      </div>
    </Modal>
  );
}
