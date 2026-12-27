"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Search } from "lucide-react";
import { useStaffRecipes } from "@/lib/hooks";
import { Input } from "@/components/ui/Input";
import { normalizeText } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";

export default function StaffRecipesPage() {
  const t = useT();
  const { lang } = useLanguage();
  const { data: lines, isError } = useStaffRecipes();
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // category → product → its lines
  const categories = useMemo(() => {
    const q = normalizeText(search);
    const byCat = new Map<string, Map<string, NonNullable<typeof lines>>>();
    for (const line of lines ?? []) {
      if (q && !normalizeText(line.product).includes(q)) continue;
      const cat = line.category ?? "—";
      if (!byCat.has(cat)) byCat.set(cat, new Map());
      const products = byCat.get(cat)!;
      products.set(line.menu_item_id, [...(products.get(line.menu_item_id) ?? []), line]);
    }
    return [...byCat].sort(([a], [b]) => a.localeCompare(b));
  }, [lines, search]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-heading text-expresso">{t("staffRecipes.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("staffRecipes.subtitle")}</p>
      </div>
      <Input
        icon={<Search className="w-4 h-4" />}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t("staffRecipes.search")}
      />
      {isError && <p className="text-sm text-destructive">{t("staffRecipes.failedToLoad")}</p>}
      {!lines && !isError && <Loader2 className="w-6 h-6 mx-auto animate-spin text-expresso/40" />}
      {lines && categories.length === 0 && <p className="text-sm text-expresso/60">{t("staffRecipes.empty")}</p>}
      {categories.map(([category, products]) => (
        <section key={category} className="space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-expresso/50">{category}</h2>
          <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5 divide-y divide-warm-roast/10 overflow-hidden">
            {[...products].map(([id, recipe]) => {
              const expanded = id === expandedId;
              const Chevron = expanded ? ChevronDown : ChevronRight;
              return (
                <div key={id}>
                  <button
                    onClick={() => setExpandedId(expanded ? null : id)}
                    aria-expanded={expanded}
                    className="w-full flex items-center gap-3 px-4 min-h-[52px] text-left font-medium text-expresso hover:bg-warm-roast/5 transition-colors"
                  >
                    <Chevron className="w-4 h-4 shrink-0 text-expresso/40" />
                    {recipe[0].product}
                  </button>
                  {expanded && (
                    <ul className="bg-muted/40 border-t border-warm-roast/10 px-4 py-2">
                      {recipe.map((line) => (
                        <li key={line.ingredient} className="flex items-center justify-between gap-3 py-2 text-sm text-expresso">
                          <span className="min-w-0 break-words">{line.ingredient}</span>
                          <span className="flex items-center gap-2 shrink-0">
                            {line.is_estimate && (
                              <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 font-medium">
                                {t("staffRecipes.approx")}
                              </span>
                            )}
                            <span className="font-bold tabular-nums">
                              {line.quantity.toLocaleString(lang)} {line.unit}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
