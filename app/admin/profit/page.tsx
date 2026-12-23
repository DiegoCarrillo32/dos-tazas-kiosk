"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import { Info } from "lucide-react";
import { DatePicker } from "@/components/ui/DatePicker";
import { Pagination } from "@/components/ui/Pagination";
import { useBusinessDate, useProfitReport, useRecipeItems } from "@/lib/hooks";
import { margin, type Profit, type ProfitReport } from "@/lib/costing";
import { usePagination } from "@/lib/usePagination";
import { cn, formatMoney } from "@/lib/utils";
import { useLanguage, useT } from "@/lib/i18n/LanguageContext";
import { StatCardsSkeleton, TableSkeleton } from "../_components/Skeletons";

/** "YYYY-MM-DD" → a Date at local midnight (never UTC — that shifts the day). */
function parseDay(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

const money = (n: number) => formatMoney(n, "CRC");

/** Whether any of these sales has a cost; without one there is no profit to state. */
const hasCost = (p: Profit) => p.sales - p.uncosted > 0 || p.cost > 0;

function marginPct(p: Profit): number | null {
  const m = margin(p.sales - p.uncosted, p.cost);
  return m == null ? null : Math.round(m * 100);
}

export default function ProfitPage() {
  const t = useT();
  const { data: today } = useBusinessDate();
  const [startDate, setStartDate] = useState<Date | undefined>(undefined);
  const [endDate, setEndDate] = useState<Date | undefined>(undefined);
  const shopToday = today ? parseDay(today) : undefined;
  const effectiveEnd = endDate ?? shopToday;
  const effectiveStart = startDate ?? (shopToday ? subDays(shopToday, 29) : undefined);
  const startStr = effectiveStart ? format(effectiveStart, "yyyy-MM-dd") : undefined;
  const endStr = effectiveEnd ? format(effectiveEnd, "yyyy-MM-dd") : undefined;

  const { data, isError } = useProfitReport(startStr, endStr);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-heading text-expresso">{t("profit.title")}</h1>
          <p className="text-expresso/60 mt-1">{t("profit.subtitle")}</p>
          <p className="text-sm text-expresso/60 mt-1">{t("profit.beforeExpenses")}</p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <DatePicker date={effectiveStart} setDate={setStartDate} placeholder={t("analytics.startDate")} className="w-full sm:w-56" />
          <span className="hidden sm:inline text-expresso/40">{t("common.to")}</span>
          <DatePicker date={effectiveEnd} setDate={setEndDate} placeholder={t("analytics.endDate")} className="w-full sm:w-56" />
        </div>
      </div>

      {data ? (
        data.products.length === 0 ? (
          <div className="bg-card p-12 rounded-2xl border border-warm-roast/10 text-center text-expresso/60 text-sm">
            {t("profit.noSales")}
          </div>
        ) : (
          <Report data={data} rangeKey={`${startStr}|${endStr}`} />
        )
      ) : isError ? (
        <div className="bg-card p-12 rounded-2xl border border-warm-roast/10 text-center text-destructive text-sm">
          {t("profit.failed")}
        </div>
      ) : (
        <>
          <StatCardsSkeleton />
          <TableSkeleton cols={6} />
        </>
      )}
    </div>
  );
}

function Report({ data, rangeKey }: { data: ProfitReport; rangeKey: string }) {
  const t = useT();
  const { lang } = useLanguage();
  const { data: recipeItems = [] } = useRecipeItems();
  const estimated = useMemo(
    () => new Set(recipeItems.filter((r) => r.is_estimate || r.ingredient?.is_estimate).map((r) => r.menu_item_id)),
    [recipeItems]
  );
  const { total } = data;
  const costed = hasCost(total);
  const approx = data.products.some((p) => hasCost(p) && estimated.has(p.id));
  const pct = marginPct(total);

  const days = usePagination(data.days, { resetKey: rangeKey });
  const products = usePagination(data.products, { resetKey: rangeKey });
  const dayLabel = (iso: string) =>
    parseDay(iso).toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" });

  return (
    <div className="space-y-6 animate-in fade-in-0 duration-200">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat
          label={t(approx ? "profit.profitApprox" : "profit.profit")}
          value={costed ? money(total.profit) : "—"}
          note={costed && pct != null ? t("profit.marginOfCosted", { pct }) : undefined}
          emphasis
        />
        <Stat label={t("profit.sales")} value={money(total.sales)} note={t("profit.salesNote")} />
        <Stat label={t("profit.cost")} value={costed ? money(total.cost) : "—"} />
        <Stat label={t("profit.uncosted")} value={money(total.uncosted)} note={t("profit.uncostedNote")} />
      </div>

      {(total.uncosted > 0 || approx) && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-warm-roast/20 bg-warm-roast/5 px-4 py-3 text-sm text-expresso/80">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-warm-roast" />
          <div className="space-y-1">
            {!costed && <p className="font-medium">{t("profit.noCostYet")}</p>}
            {total.uncosted > 0 && <p>{t("profit.uncostedHelp")}</p>}
            {approx && <p>{t("profit.approxHelp")}</p>}
          </div>
        </div>
      )}

      <ProfitTable
        title={t("profit.byDay")}
        firstCol={t("profit.day")}
        rows={days.pageRows.map((d) => ({ key: d.date, label: dayLabel(d.date), ...d }))}
        footer={<Pagination {...days} />}
      />
      <ProfitTable
        title={t("profit.byProduct")}
        firstCol={t("profit.product")}
        showUnits
        rows={products.pageRows.map((p) => ({
          key: p.id,
          label: p.name,
          approx: hasCost(p) && estimated.has(p.id),
          ...p,
        }))}
        footer={<Pagination {...products} />}
      />
    </div>
  );
}

function Stat({ label, value, note, emphasis }: { label: string; value: string; note?: string; emphasis?: boolean }) {
  return (
    <div className="bg-card p-4 sm:p-6 rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5">
      <p className="text-sm font-medium text-expresso/60">{label}</p>
      <p className={cn("text-xl sm:text-3xl font-bold mt-2", emphasis ? "text-coffee-fruit" : "text-expresso")}>{value}</p>
      {note && <p className="text-xs text-expresso/60 mt-1">{note}</p>}
    </div>
  );
}

type Row = Profit & { key: string; label: string; quantity?: number; approx?: boolean };

function ProfitTable({
  title,
  firstCol,
  rows,
  showUnits,
  footer,
}: {
  title: string;
  firstCol: string;
  rows: Row[];
  showUnits?: boolean;
  footer: React.ReactNode;
}) {
  const t = useT();
  const th = "px-3 sm:px-4 py-3 text-sm font-medium text-expresso/70 text-right first:text-left";
  const td = "px-3 sm:px-4 py-3 text-sm text-expresso/70 text-right tabular-nums whitespace-nowrap";
  return (
    <section className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm shadow-warm-roast/5 overflow-hidden">
      <h2 className="px-4 pt-4 pb-2 text-lg font-heading text-expresso">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-warm-roast/10 bg-muted/40">
              <th className={th}>{firstCol}</th>
              <th className={th}>{t("profit.profit")}</th>
              <th className={th}>{t("profit.margin")}</th>
              {showUnits && <th className={th}>{t("profit.units")}</th>}
              <th className={th}>{t("profit.sales")}</th>
              <th className={th}>{t("profit.costShort")}</th>
              <th className={cn(th, "whitespace-nowrap")}>{t("profit.uncostedShort")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-warm-roast/10">
            {rows.map((r) => {
              const costed = hasCost(r);
              const pct = marginPct(r);
              return (
                <tr key={r.key}>
                  <td className="px-3 sm:px-4 py-3 text-sm font-medium text-expresso min-w-[7rem]">
                    {r.label}
                    {r.approx && (
                      <span className="ml-1.5 inline-block text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 font-medium">
                        {t("profit.approx")}
                      </span>
                    )}
                  </td>
                  <td className={cn(td, "font-bold", r.profit < 0 ? "text-destructive" : "text-expresso")}>
                    {costed ? money(r.profit) : "—"}
                  </td>
                  <td className={td}>{costed && pct != null ? `${pct}%` : "—"}</td>
                  {showUnits && <td className={td}>{r.quantity}</td>}
                  <td className={td}>{money(r.sales)}</td>
                  <td className={td}>{costed ? money(r.cost) : "—"}</td>
                  <td className={td}>{r.uncosted > 0 ? money(r.uncosted) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footer}
    </section>
  );
}
