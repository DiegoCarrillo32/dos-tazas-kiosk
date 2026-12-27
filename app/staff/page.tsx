"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { useCreateShortage } from "@/lib/hooks";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { useToast } from "@/components/ui/Feedback";
import { ShortageList } from "@/components/ShortageList";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/LanguageContext";

export default function StaffShortagesPage() {
  const t = useT();
  const toast = useToast();
  const createMut = useCreateShortage();
  const [item, setItem] = useState("");
  const [isOut, setIsOut] = useState(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = item.trim();
    if (!name || createMut.isPending) return;
    createMut.mutate(
      { item: name, is_out: isOut },
      {
        onSuccess: () => {
          setItem("");
          toast(t("shortages.sent", { item: name }), "success");
        },
        onError: () => toast(t("shortages.failedToSend")),
      }
    );
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-heading text-expresso">{t("shortages.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("shortages.subtitle")}</p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-card rounded-2xl shadow-sm shadow-warm-roast/5 border border-warm-roast/10 p-4 sm:p-6 space-y-4"
      >
        <div>
          <Label htmlFor="shortage-item" className="mb-1 block">{t("shortages.item")}</Label>
          <Input
            id="shortage-item"
            value={item}
            onChange={(e) => setItem(e.target.value)}
            placeholder={t("shortages.itemHint")}
            maxLength={120}
            autoComplete="off"
          />
        </div>
        <div className="grid grid-cols-2 gap-1 bg-warm-roast/10 p-1 rounded-lg">
          {[true, false].map((out) => (
            <button
              key={String(out)}
              type="button"
              aria-pressed={isOut === out}
              onClick={() => setIsOut(out)}
              className={cn(
                "min-h-[44px] rounded-md text-sm font-medium transition-colors",
                isOut === out ? "bg-card shadow-sm text-expresso" : "text-expresso/60 hover:text-expresso"
              )}
            >
              {t(out ? "shortages.out" : "shortages.low")}
            </button>
          ))}
        </div>
        <Button
          type="submit"
          className="w-full"
          disabled={!item.trim()}
          isLoading={createMut.isPending}
          leftIcon={<Send className="w-4 h-4" />}
        >
          {t("shortages.send")}
        </Button>
      </form>

      <ShortageList />
    </div>
  );
}
