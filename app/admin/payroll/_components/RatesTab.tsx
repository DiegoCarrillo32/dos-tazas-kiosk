"use client";

import { useState } from "react";
import { Edit2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { useDeleteRates, usePayrollRates, useSaveRates } from "@/lib/payrollQueries";
import { ratesFor, type PayrollRates } from "@/lib/payroll";
import { cn } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../../_components/Skeletons";
import { CARD, Empty, Field, ICON_BUTTON, useDates } from "./shared";

export function RatesTab({ today }: { today: string }) {
  const t = useT();
  const { lang } = useLanguage();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { day } = useDates();
  const { data: rates, isError } = usePayrollRates();
  const deleteMut = useDeleteRates();
  const [editing, setEditing] = useState<PayrollRates | "new" | null>(null);

  if (isError) return <Empty error>{t("payroll.loadFailed")}</Empty>;
  if (!rates) return <CardListSkeleton rows={2} />;

  const current = ratesFor(rates, today);
  const pct = (n: number) => `${n.toLocaleString(lang, { maximumFractionDigits: 3 })}%`;

  const handleDelete = async (r: PayrollRates) => {
    if (!(await confirmDialog(t("payroll.deleteRatesConfirm", { date: day(r.valid_from) })))) return;
    deleteMut.mutate(r.id, { onError: () => toast(t("payroll.failedToDelete")) });
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-expresso/60 max-w-2xl">{t("payroll.ratesHelp")}</p>
      <Button onClick={() => setEditing("new")} leftIcon={<Plus className="w-4 h-4" />}>{t("payroll.addRates")}</Button>
      <div className={cn(CARD, "divide-y divide-warm-roast/10")}>
        {rates.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-3 p-3 sm:p-4">
            <div className="min-w-0">
              <p className={cn("font-medium", r.id === current?.id ? "text-coffee-fruit" : "text-expresso")}>
                {t("payroll.validFrom")}: {day(r.valid_from)}
              </p>
              <p className="text-sm text-expresso/60 mt-0.5">
                {t("payroll.employeePct")}: {pct(r.employee_pct)} · {t("payroll.employerPct")}: {pct(r.employer_pct)} · {t("payroll.insPct")}: {pct(r.ins_pct)}
              </p>
            </div>
            <div className="flex shrink-0">
              <button onClick={() => setEditing(r)} aria-label={t("common.edit")} className={cn(ICON_BUTTON, "hover:text-coffee-fruit")}>
                <Edit2 className="w-4 h-4" />
              </button>
              <button onClick={() => handleDelete(r)} aria-label={t("common.delete")} className={cn(ICON_BUTTON, "hover:text-destructive")}>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
      {editing && (
        <RatesForm
          entry={editing === "new" ? null : editing}
          base={editing === "new" ? rates[0] : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** New rates start as a copy of the latest ones: usually one figure changes. */
function RatesForm({ entry, base, onClose }: { entry: PayrollRates | null; base?: PayrollRates; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const saveMut = useSaveRates();
  const [form, setForm] = useState({
    valid_from: entry?.valid_from ?? "",
    employee_pct: String(base?.employee_pct ?? ""),
    employer_pct: String(base?.employer_pct ?? ""),
    ins_pct: String(base?.ins_pct ?? 0),
    child_credit: String(base?.child_credit ?? 0),
    spouse_credit: String(base?.spouse_credit ?? 0),
  });
  const [brackets, setBrackets] = useState(() =>
    Array.from({ length: 4 }, (_, i) => ({
      over: String(base?.tax_brackets[i]?.over ?? ""),
      pct: String(base?.tax_brackets[i]?.pct ?? ""),
    }))
  );
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const number = { type: "number", inputMode: "decimal", min: 0, step: "any" } as const;
  const ok = (s: string) => s !== "" && Number(s) >= 0;
  const { valid_from, ...figures } = form;
  const filled = brackets.filter((b) => b.over !== "" || b.pct !== "");
  const valid = !!valid_from && Object.values(figures).every(ok) && filled.every((b) => ok(b.over) && ok(b.pct));

  const handleSave = () =>
    saveMut.mutate(
      {
        id: entry?.id,
        valid_from,
        employee_pct: Number(form.employee_pct),
        employer_pct: Number(form.employer_pct),
        ins_pct: Number(form.ins_pct),
        child_credit: Number(form.child_credit),
        spouse_credit: Number(form.spouse_credit),
        tax_brackets: filled.map((b) => ({ over: Number(b.over), pct: Number(b.pct) })),
      },
      {
        onSuccess: onClose,
        onError: (err) => toast(t((err as { code?: string }).code === "23505" ? "payroll.ratesDateTaken" : "payroll.failedToSave")),
      }
    );

  return (
    <Modal
      onClose={onClose}
      title={t(entry ? "payroll.editRates" : "payroll.addRates")}
      size="lg"
      footer={
        <Button onClick={handleSave} disabled={!valid} isLoading={saveMut.isPending} leftIcon={<Save className="w-4 h-4" />} className="w-full">
          {t("common.save")}
        </Button>
      }
    >
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label={t("payroll.validFrom")}><Input type="date" value={form.valid_from} onChange={set("valid_from")} /></Field>
        <Field label={t("payroll.employeePct")}><Input {...number} value={form.employee_pct} onChange={set("employee_pct")} /></Field>
        <div className="sm:col-span-2">
          <Field label={t("payroll.employerPct")} hint={t("payroll.employerHelp")}>
            <Input {...number} value={form.employer_pct} onChange={set("employer_pct")} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={t("payroll.insPct")} hint={t("payroll.insHelp")}>
            <Input {...number} value={form.ins_pct} onChange={set("ins_pct")} />
          </Field>
        </div>
        <h4 className="sm:col-span-2 font-bold text-expresso">{t("payroll.brackets")}</h4>
        {brackets.map((b, i) => {
          const setBracket = (k: "over" | "pct") => (e: React.ChangeEvent<HTMLInputElement>) =>
            setBrackets(brackets.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
          return (
            <div key={i} className="sm:col-span-2 grid grid-cols-[1fr_6rem] gap-4">
              <Field label={t("payroll.over")}><Input {...number} value={b.over} onChange={setBracket("over")} /></Field>
              <Field label={t("payroll.pct")}><Input {...number} value={b.pct} onChange={setBracket("pct")} /></Field>
            </div>
          );
        })}
        <Field label={t("payroll.childCredit")}><Input {...number} value={form.child_credit} onChange={set("child_credit")} /></Field>
        <Field label={t("payroll.spouseCredit")}><Input {...number} value={form.spouse_credit} onChange={set("spouse_credit")} /></Field>
      </div>
    </Modal>
  );
}
