"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import type { MenuItem, RecipeItem } from "@/lib/types";
import {
  useAllMenuItems,
  useIngredients,
  useRecipeItems,
  useLocationSettings,
  useCreateRecipeItem,
  useUpdateRecipeItem,
  useDeleteRecipeItem,
} from "@/lib/hooks";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { Checkbox } from "@/components/ui/Checkbox";
import { useToast } from "@/components/ui/Feedback";
import { cn, formatMoney, normalizeText } from "@/lib/utils";
import { MIN_MARGIN, formatUnitCost, margin, netOfTax, recipeCost } from "@/lib/costing";
import { useT } from "@/lib/i18n/LanguageContext";
import { CardListSkeleton } from "../_components/Skeletons";

export default function RecipesPage() {
  const t = useT();
  const { data: items = [], isLoading: loadingItems } = useAllMenuItems();
  const { data: recipeItems = [], isLoading: loadingRecipes } = useRecipeItems();
  const { data: settings } = useLocationSettings();
  const taxRate = Number(settings?.tax_rate ?? 0.13);

  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const linesByItem = useMemo(() => {
    const map: Record<string, RecipeItem[]> = {};
    for (const r of recipeItems) (map[r.menu_item_id] ??= []).push(r);
    return map;
  }, [recipeItems]);

  const products = useMemo(() => items.filter((i) => i.is_active), [items]);
  const withRecipe = products.filter((p) => linesByItem[p.id]?.length).length;

  const groups = useMemo(() => {
    const q = normalizeText(search);
    const byCat: Record<string, MenuItem[]> = {};
    for (const p of products) {
      if (q && !normalizeText(p.name).includes(q)) continue;
      if (onlyMissing && linesByItem[p.id]?.length) continue;
      (byCat[p.category?.name ?? "—"] ??= []).push(p);
    }
    return Object.entries(byCat).sort(([a], [b]) => a.localeCompare(b));
  }, [products, search, onlyMissing, linesByItem]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <div>
        <h1 className="text-2xl font-heading text-expresso">{t("recipes.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("recipes.subtitle")}</p>
        {!loadingItems && (
          <p className="text-sm text-expresso/50 mt-2">
            {t("recipes.summary", { withRecipe, total: products.length })}
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <Input
          icon={<Search className="w-4 h-4" />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("recipes.search")}
          className="sm:max-w-sm"
        />
        <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
          <Checkbox checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
          <span className="text-sm font-medium text-expresso/80">{t("recipes.onlyMissing")}</span>
        </label>
      </div>

      {loadingItems || loadingRecipes ? (
        <CardListSkeleton rows={8} />
      ) : groups.length === 0 ? (
        <div className="bg-card p-12 rounded-2xl border border-warm-roast/10 text-center text-expresso/40 text-sm">
          {t("recipes.noProducts")}
        </div>
      ) : (
        <div className="space-y-6 animate-in fade-in-0 duration-200">
          {groups.map(([cat, prods]) => (
            <section key={cat} className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-expresso/50">{cat}</h2>
              <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5 divide-y divide-warm-roast/10 overflow-hidden">
                {prods.map((p) => (
                  <ProductRow
                    key={p.id}
                    product={p}
                    lines={linesByItem[p.id] ?? []}
                    taxRate={taxRate}
                    expanded={expandedId === p.id}
                    onToggle={() => setExpandedId(expandedId === p.id ? null : p.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function ProductRow({
  product,
  lines,
  taxRate,
  expanded,
  onToggle,
}: {
  product: MenuItem;
  lines: RecipeItem[];
  taxRate: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const price = Number(product.price);
  const cost = recipeCost(lines);
  const m = cost == null ? null : margin(price, cost, taxRate);
  const hasEstimates = lines.some((l) => l.is_estimate || l.ingredient?.is_estimate);
  const below = m != null && m < MIN_MARGIN;

  return (
    <div>
      <button onClick={onToggle} className="w-full flex items-center justify-between gap-3 p-3 sm:p-4 text-left hover:bg-warm-roast/5 transition-colors">
        <div className="flex items-center gap-3 min-w-0">
          {expanded ? <ChevronDown className="w-4 h-4 shrink-0 text-expresso/40" /> : <ChevronRight className="w-4 h-4 shrink-0 text-expresso/40" />}
          <div className="min-w-0">
            <span className="font-medium text-expresso">{product.name}</span>
            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
              <span className="text-xs text-expresso/50">{formatMoney(price, "CRC")}</span>
              {cost == null && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-expresso/60 font-medium">{t("recipes.noRecipe")}</span>
              )}
              {hasEstimates && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 font-medium">{t("recipes.hasEstimates")}</span>
              )}
              {below && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-medium inline-flex items-center gap-1">
                  <TriangleAlert className="w-3 h-3" />
                  {t("recipes.belowMin", { pct: Math.round(MIN_MARGIN * 100) })}
                </span>
              )}
            </div>
          </div>
        </div>
        {cost != null && (
          <div className="text-right shrink-0">
            <div className={cn("text-sm font-bold", below ? "text-destructive" : "text-expresso")}>
              {m == null ? "—" : `${Math.round(m * 100)}%`}
            </div>
            <div className="text-xs text-expresso/50 whitespace-nowrap">
              {t("recipes.cost")} {formatMoney(cost, "CRC")}
            </div>
          </div>
        )}
      </button>
      {expanded && <RecipeEditor product={product} lines={lines} cost={cost} taxRate={taxRate} />}
    </div>
  );
}

function RecipeEditor({
  product,
  lines,
  cost,
  taxRate,
}: {
  product: MenuItem;
  lines: RecipeItem[];
  cost: number | null;
  taxRate: number;
}) {
  const t = useT();
  const toast = useToast();
  const { data: ingredients = [] } = useIngredients();
  const createMut = useCreateRecipeItem();
  const updateMut = useUpdateRecipeItem();
  const deleteMut = useDeleteRecipeItem();

  const [newIngredientId, setNewIngredientId] = useState("");
  const [newQty, setNewQty] = useState("");

  const used = new Set(lines.map((l) => l.ingredient_id));
  const available = ingredients.filter((i) => !used.has(i.id));
  const newUnit = ingredients.find((i) => i.id === newIngredientId)?.unit;
  const net = netOfTax(Number(product.price), taxRate);
  const onError = () => toast(t("recipes.failedToSave"));

  const addLine = () => {
    const quantity = parseFloat(newQty);
    if (!newIngredientId || !(quantity > 0)) return;
    createMut.mutate(
      { menu_item_id: product.id, ingredient_id: newIngredientId, quantity, is_estimate: false },
      { onSuccess: () => { setNewIngredientId(""); setNewQty(""); }, onError }
    );
  };

  const saveQty = (line: RecipeItem, text: string) => {
    const quantity = parseFloat(text);
    if (!(quantity > 0) || quantity === Number(line.quantity)) return;
    updateMut.mutate({ id: line.id, updates: { quantity } }, { onError });
  };

  return (
    <div className="border-t border-warm-roast/10 p-3 sm:p-4 bg-muted/40 space-y-3">
      {lines.length === 0 ? (
        <p className="text-sm text-expresso/50">{t("recipes.emptyRecipe")}</p>
      ) : (
        <div className="space-y-2">
          {lines.map((line) => {
            const ing = line.ingredient;
            const lineCost = Number(line.quantity) * Number(ing?.unit_cost ?? 0);
            return (
              <div key={line.id} className="bg-card rounded-lg border border-warm-roast/10 p-2 sm:p-3 flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[10rem]">
                  <span className="text-sm font-medium text-expresso">{ing?.name}</span>
                  <span className="block text-xs text-expresso/50">
                    {formatUnitCost(ing?.unit_cost ?? 0)}/{ing?.unit}
                    {ing?.is_estimate ? ` · ${t("ingredients.estimate")}` : ""}
                  </span>
                </div>
                <div className="flex items-center gap-1 w-32">
                  <Input
                    key={`${line.id}-${line.quantity}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    defaultValue={Number(line.quantity)}
                    onBlur={(e) => saveQty(line, e.target.value)}
                    aria-label={t("recipes.quantity")}
                  />
                  <span className="text-xs text-expresso/60 w-10">{ing?.unit}</span>
                </div>
                <label className="flex items-center gap-1.5 min-h-[44px] cursor-pointer">
                  <Checkbox
                    checked={line.is_estimate}
                    onChange={(e) => updateMut.mutate({ id: line.id, updates: { is_estimate: e.target.checked } }, { onError })}
                  />
                  <span className="text-xs text-expresso/70">{t("recipes.estimate")}</span>
                </label>
                <span className="text-sm font-medium text-expresso w-20 text-right">{formatMoney(lineCost, "CRC")}</span>
                <button
                  onClick={() => deleteMut.mutate(line.id, { onError })}
                  aria-label={t("common.delete")}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-expresso/40 hover:text-destructive transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {ingredients.length === 0 ? (
        <p className="text-sm text-expresso/50">{t("recipes.noIngredients")}</p>
      ) : (
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="flex-1 min-w-0">
            <Select value={newIngredientId} onChange={(e) => setNewIngredientId(e.target.value)} aria-label={t("recipes.ingredient")}>
              <option value="">{t("recipes.chooseIngredient")}</option>
              {available.map((i) => (
                <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-1 sm:w-36">
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={newQty}
              onChange={(e) => setNewQty(e.target.value)}
              placeholder={t("recipes.quantity")}
            />
            <span className="text-xs text-expresso/60 w-10">{newUnit ?? ""}</span>
          </div>
          <Button
            onClick={addLine}
            disabled={!newIngredientId || !(parseFloat(newQty) > 0)}
            isLoading={createMut.isPending}
            leftIcon={<Plus className="w-4 h-4" />}
          >
            {t("recipes.addLine")}
          </Button>
        </div>
      )}

      {cost != null && (
        <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 pt-2 border-t border-warm-roast/10 text-sm">
          <span className="text-expresso/60">{t("recipes.price")}: <span className="text-expresso font-medium">{formatMoney(net, "CRC")}</span></span>
          <span className="text-expresso/60">{t("recipes.cost")}: <span className="text-expresso font-medium">{formatMoney(cost, "CRC")}</span></span>
          <span className="text-expresso/60">{t("recipes.profit")}: <span className="text-expresso font-bold">{formatMoney(net - cost, "CRC")}</span></span>
        </div>
      )}
    </div>
  );
}
