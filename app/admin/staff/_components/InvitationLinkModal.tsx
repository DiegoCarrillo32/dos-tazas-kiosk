"use client";

import { useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Feedback";
import { useT } from "@/lib/i18n/LanguageContext";

/** Shows a new invitation's link — the only time it can be seen. */
export function InvitationLinkModal({
  name,
  location,
  link,
  onClose,
}: {
  name: string;
  location: string;
  link: string;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast(t("staff.copyFailed"));
    }
  };

  // Rejects when the person closes the share sheet: nothing to report.
  const share = () =>
    navigator.share({ text: t("staff.shareText", { name, location }), url: link }).catch(() => {});

  return (
    <Modal title={t("staff.linkTitle", { name })} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-expresso/70">{t("staff.linkHelp", { name })}</p>
        <Input readOnly value={link} aria-label={t("staff.linkTitle", { name })} onFocus={(e) => e.target.select()} />
        <p className="text-xs text-expresso/60">{t("staff.linkOnce")}</p>
        <div className="flex flex-col gap-2">
          <Button onClick={copy} leftIcon={copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}>
            {copied ? t("staff.copied") : t("staff.copyLink")}
          </Button>
          {typeof navigator.share === "function" && (
            <Button variant="secondary" onClick={share} leftIcon={<Share2 className="w-4 h-4" />}>
              {t("staff.shareLink")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
