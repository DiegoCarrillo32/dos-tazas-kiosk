"use client";

import { useState } from "react";
import { Check, Edit2, Minus, Plus, Save, Trash2 } from "lucide-react";
import { useBusinessDate, useChecklist, useDeleteChecklistTask, useSaveChecklistTask } from "@/lib/hooks";
import { CHECKLIST_DAYS, type ChecklistList, type ChecklistTask } from "@/lib/queries";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { cn } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../_components/Skeletons";

const LISTS: ChecklistList[] = ["open", "close"];
const ICON_BUTTON = "min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-expresso/40 transition-colors";

export default function AdminChecklistPage() {
  const t = useT();
  const { lang } = useLanguage();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { data: tasks, isError } = useChecklist();
  const { data: today } = useBusinessDate();
  const deleteMut = useDeleteChecklistTask();
  const [picked, setPicked] = useState("");
  const [editing, setEditing] = useState<ChecklistTask | "new" | null>(null);

  const day = picked || today;
  const oldest = today && new Date(Date.parse(today) - CHECKLIST_DAYS * 86_400_000).toISOString().slice(0, 10);

  const handleDelete = async (task: ChecklistTask) => {
    if (!(await confirmDialog(t("checklist.deleteConfirm", { name: task.name })))) return;
    deleteMut.mutate(task.id, { onError: () => toast(t("checklist.failedToSave")) });
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
        <div>
          <h1 className="text-2xl font-heading text-expresso">{t("checklist.title")}</h1>
          <p className="text-expresso/60 mt-1">{t("checklist.adminSubtitle")}</p>
        </div>
        <Button onClick={() => setEditing("new")} leftIcon={<Plus className="w-4 h-4" />} className="shrink-0">
          {t("checklist.add")}
        </Button>
      </div>

      {isError && <p className="text-sm text-destructive">{t("checklist.failedToLoad")}</p>}
      {!tasks || !day ? (
        !isError && <CardListSkeleton rows={6} />
      ) : (
        <>
          <Label className="block sm:max-w-xs">
            <span className="mb-1 block">{t("checklist.day")}</span>
            <Input type="date" min={oldest} max={today} value={day} onChange={(e) => setPicked(e.target.value)} />
          </Label>
          {LISTS.map((list) => {
            // A task added later was not pending on an earlier day.
            const rows = tasks.filter(
              (x) => x.list === list && new Date(x.created_at).toLocaleDateString("en-CA") <= day
            );
            const doneOn = (x: ChecklistTask) => x.done.find((d) => d.date === day);
            return (
              <section key={list} className="bg-card rounded-2xl shadow-sm shadow-warm-roast/5 border border-warm-roast/10 overflow-hidden">
                <div className="flex items-center justify-between gap-3 p-4 sm:px-6 border-b border-warm-roast/10">
                  <h2 className="font-bold text-expresso">{t(`checklist.${list}`)}</h2>
                  <span className="text-sm text-expresso/60">
                    {t("checklist.progress", { done: rows.filter(doneOn).length, total: rows.length })}
                  </span>
                </div>
                {rows.length === 0 && <p className="px-4 sm:px-6 py-6 text-sm text-expresso/60">{t("checklist.empty")}</p>}
                <ul className="divide-y divide-warm-roast/10">
                  {rows.map((task) => {
                    const done = doneOn(task);
                    const Icon = done ? Check : Minus;
                    return (
                      <li key={task.id} className="flex items-center gap-3 px-4 sm:px-6 py-2">
                        <Icon className={cn("w-5 h-5 shrink-0", done ? "text-green-700 dark:text-green-400" : "text-expresso/30")} />
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-expresso break-words">{task.name}</p>
                          <p className="text-xs text-expresso/60 mt-0.5">
                            {done
                              ? [
                                  done.person?.first_name,
                                  new Date(done.done_at).toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" }),
                                ].filter(Boolean).join(" · ")
                              : t("checklist.notDone")}
                          </p>
                        </div>
                        <div className="flex shrink-0">
                          <button onClick={() => setEditing(task)} aria-label={t("common.edit")} className={cn(ICON_BUTTON, "hover:text-coffee-fruit")}>
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button onClick={() => handleDelete(task)} aria-label={t("common.delete")} className={cn(ICON_BUTTON, "hover:text-destructive")}>
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </>
      )}
      {editing && <TaskForm task={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskForm({ task, onClose }: { task: ChecklistTask | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const saveMut = useSaveChecklistTask();
  const [name, setName] = useState(task?.name ?? "");
  const [list, setList] = useState((task?.list ?? "open") as ChecklistList);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    saveMut.mutate(
      { id: task?.id, name: name.trim(), list },
      { onSuccess: onClose, onError: () => toast(t("checklist.failedToSave")) }
    );
  };

  return (
    <Modal onClose={onClose} title={t(task ? "checklist.edit" : "checklist.add")}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Label className="block">
          <span className="mb-1 block">{t("checklist.name")}</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} autoFocus />
        </Label>
        <Label className="block">
          <span className="mb-1 block">{t("checklist.list")}</span>
          <Select value={list} onChange={(e) => setList(e.target.value as ChecklistList)}>
            {LISTS.map((x) => <option key={x} value={x}>{t(`checklist.${x}`)}</option>)}
          </Select>
        </Label>
        <Button type="submit" disabled={!name.trim()} isLoading={saveMut.isPending} leftIcon={<Save className="w-4 h-4" />} className="w-full">
          {t("common.save")}
        </Button>
      </form>
    </Modal>
  );
}
