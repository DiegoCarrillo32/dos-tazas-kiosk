"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Modal } from "@/components/ui/Modal";
import { useT } from "@/lib/i18n/LanguageContext";

export function VoidDialog({
  orderLabel,
  isLoading,
  onConfirm,
  onClose,
}: {
  orderLabel: string;
  isLoading: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState("");

  return (
    <Modal title={t("counter.voidTitle", { id: orderLabel })} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-expresso/70">{t("counter.voidWarning")}</p>
        <div>
          <Label className="mb-1 block">{t("counter.voidReason")}</Label>
          <Input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("counter.voidReasonPlaceholder")}
          />
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" size="lg" className="flex-1" onClick={onClose} disabled={isLoading}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" size="lg" className="flex-1" onClick={() => onConfirm(reason.trim())} isLoading={isLoading}>
            {t("counter.void")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
