"use client";

import { useMemo, useState } from "react";
import { Plus, Edit2, Trash2, Save, Search } from "lucide-react";
import type { Ingredient, IngredientUnit } from "@/lib/types";
import type { IngredientInput } from "@/lib/queries";
import {
  useIngredients,
  useRecipeItems,
  useCreateIngredient,
  useUpdateIngredient,
  useDeleteIngredient,
} from "@/lib/hooks";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { Checkbox } from "@/components/ui/Checkbox";
import { Modal } from "@/components/ui/Modal";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { formatMoney, normalizeText } from "@/lib/utils";
import { formatUnitCost } from "@/lib/costing";
import { useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../_components/Skeletons";

const UNITS: IngredientUnit[] = ["g", "ml", "unidad"];

const EMPTY: IngredientInput = {
  name: "",
  category: null,
  unit: "g",
  purchase_description: null,
  purchase_price: 0,
  purchase_quantity: 1,
  is_estimate: false,
  notes: null,
};

export default function IngredientsPage() {
  const t = useT();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const { data: ingredients = [], isLoading } = useIngredients();
  const { data: recipeItems = [] } = useRecipeItems();
  const createMut = useCreateIngredient();
  const updateMut = useUpdateIngredient();
  const deleteMut = useDeleteIngredient();

  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<IngredientInput | null>(null);
  // Number fields are kept as text while typing so "0." and "" are allowed.
  const [priceText, setPriceText] = useState("");
  const [qtyText, setQtyText] = useState("");

  const usage = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of recipeItems) map[r.ingredient_id] = (map[r.ingredient_id] ?? 0) + 1;
    return map;
  }, [recipeItems]);

  const groups = useMemo(() => {
    const q = normalizeText(search);
    const filtered = ingredients.filter((i) => !q || normalizeText(i.name).includes(q));
    const byCat: Record<string, Ingredient[]> = {};
    for (const i of filtered) (byCat[i.category || "—"] ??= []).push(i);
    return Object.entries(byCat).sort(([a], [b]) => a.localeCompare(b));
  }, [ingredients, search]);

  const categories = useMemo(
    () => [...new Set(ingredients.map((i) => i.category).filter(Boolean) as string[])].sort(),
    [ingredients]
  );

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY);
    setPriceText("");
    setQtyText("");
  };

  const openEdit = (i: Ingredient) => {
    setEditingId(i.id);
    setForm({
      name: i.name,
      category: i.category,
      unit: i.unit,
      purchase_description: i.purchase_description,
      purchase_price: Number(i.purchase_price),
      purchase_quantity: Number(i.purchase_quantity),
      is_estimate: i.is_estimate,
      notes: i.notes,
    });
    setPriceText(String(Number(i.purchase_price)));
    setQtyText(String(Number(i.purchase_quantity)));
  };

  const price = parseFloat(priceText);
  const qty = parseFloat(qtyText);
  const valid = !!form?.name.trim() && price >= 0 && qty > 0;

  const handleSave = () => {
    if (!form || !valid) return;
    const payload: IngredientInput = {
      ...form,
      name: form.name.trim(),
      category: form.category?.trim() || null,
      purchase_description: form.purchase_description?.trim() || null,
      notes: form.notes?.trim() || null,
      purchase_price: price,
      purchase_quantity: qty,
    };
    const opts = { onSuccess: () => setForm(null), onError: () => toast(t("ingredients.failedToSave")) };
    if (editingId) updateMut.mutate({ id: editingId, updates: payload }, opts);
    else createMut.mutate(payload, opts);
  };

  const handleDelete = async (i: Ingredient) => {
    if (usage[i.id]) {
      toast(t("ingredients.inUse", { name: i.name }));
      return;
    }
    if (!(await confirmDialog(t("ingredients.deleteConfirm", { name: i.name })))) return;
    deleteMut.mutate(i.id, {
      onSuccess: () => toast(t("ingredients.deleted", { name: i.name }), "success"),
      onError: () => toast(t("ingredients.failedToDelete")),
    });
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-heading text-expresso">{t("ingredients.title")}</h1>
          <p className="text-expresso/60 mt-1">{t("ingredients.subtitle")}</p>
        </div>
        <Button onClick={openCreate} leftIcon={<Plus className="w-4 h-4" />}>
          {t("ingredients.add")}
        </Button>
      </div>

      <Input
        icon={<Search className="w-4 h-4" />}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("ingredients.search")}
        className="sm:max-w-sm"
      />

      {form && (
        <Modal onClose={() => setForm(null)} title={editingId ? t("ingredients.edit") : t("ingredients.new")} size="lg">
          <div className="space-y-4">
            <div>
              <Label className="mb-1 block">{t("ingredients.name")}</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label className="mb-1 block">{t("ingredients.category")}</Label>
                <Input
                  list="ingredient-categories"
                  value={form.category ?? ""}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                />
                <datalist id="ingredient-categories">
                  {categories.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div>
                <Label className="mb-1 block">{t("ingredients.unit")}</Label>
                <Select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value as IngredientUnit })}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </Select>
              </div>
            </div>
            <div>
              <Label className="mb-1 block">{t("ingredients.purchaseDescription")}</Label>
              <Input
                value={form.purchase_description ?? ""}
                onChange={(e) => setForm({ ...form, purchase_description: e.target.value })}
                placeholder={t("ingredients.purchaseDescriptionHint")}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label className="mb-1 block">{t("ingredients.purchasePrice")}</Label>
                <Input type="number" inputMode="decimal" min={0} step="any" value={priceText} onChange={(e) => setPriceText(e.target.value)} />
              </div>
              <div>
                <Label className="mb-1 block">{t("ingredients.purchaseQuantity")}</Label>
                <Input type="number" inputMode="decimal" min={0} step="any" value={qtyText} onChange={(e) => setQtyText(e.target.value)} />
                <p className="mt-1 text-xs text-expresso/50">{t("ingredients.purchaseQuantityHint", { unit: form.unit })}</p>
              </div>
            </div>
            <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm flex justify-between">
              <span className="text-expresso/60">{t("ingredients.unitCost", { unit: form.unit })}</span>
              <span className="font-bold text-expresso">{valid ? formatUnitCost(price / qty) : "—"}</span>
            </div>
            <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
              <Checkbox checked={form.is_estimate} onChange={(e) => setForm({ ...form, is_estimate: e.target.checked })} />
              <span className="text-sm font-medium text-expresso/80">
                {t("ingredients.estimate")} <span className="font-normal text-expresso/50">· {t("ingredients.estimateHint")}</span>
              </span>
            </label>
            <div>
              <Label className="mb-1 block">{t("ingredients.notes")}</Label>
              <textarea
                value={form.notes ?? ""}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={3}
                className="w-full rounded-lg border border-warm-roast/20 bg-card text-expresso text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-coffee-fruit/30 focus:border-coffee-fruit"
              />
            </div>
            <Button
              onClick={handleSave}
              disabled={!valid}
              isLoading={createMut.isPending || updateMut.isPending}
              leftIcon={<Save className="w-4 h-4" />}
              className="w-full"
            >
              {editingId ? t("common.update") : t("common.create")}
            </Button>
          </div>
        </Modal>
      )}

      {isLoading ? (
        <CardListSkeleton rows={6} />
      ) : ingredients.length === 0 || groups.length === 0 ? (
        <div className="bg-card p-12 rounded-2xl border border-warm-roast/10 text-center text-expresso/40 text-sm">
          {ingredients.length === 0 ? t("ingredients.empty") : t("ingredients.noMatch")}
        </div>
      ) : (
        <div className="space-y-6 animate-in fade-in-0 duration-200">
          {groups.map(([cat, items]) => (
            <section key={cat} className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-expresso/50">{cat}</h2>
              <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5 divide-y divide-warm-roast/10">
                {items.map((i) => (
                  <div key={i.id} className="flex items-center justify-between gap-3 p-3 sm:p-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-expresso">{i.name}</span>
                        {i.is_estimate && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 font-medium">
                            {t("ingredients.estimate")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-expresso/50 mt-0.5 truncate">
                        {formatMoney(i.purchase_price, "CRC")} · {i.purchase_description || `${Number(i.purchase_quantity)} ${i.unit}`}
                        {usage[i.id] ? ` · ${t("ingredients.usedIn", { n: usage[i.id] })}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-sm font-bold text-expresso mr-1 whitespace-nowrap">
                        {formatUnitCost(i.unit_cost)}<span className="font-normal text-expresso/50">/{i.unit}</span>
                      </span>
                      <button onClick={() => openEdit(i)} aria-label={t("common.edit")} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-expresso/40 hover:text-coffee-fruit transition-colors">
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button onClick={() => handleDelete(i)} aria-label={t("common.delete")} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-expresso/40 hover:text-destructive transition-colors">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
