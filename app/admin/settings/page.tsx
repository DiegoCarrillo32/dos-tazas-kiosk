"use client";

import { useState, useEffect } from "react";
import { Save, User, LogOut, Store } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import {
  useCurrentProfile,
  useUpdateOwnProfile,
  useLocationSettings,
  useUpdateLocationSettings,
  useLogout,
} from "@/lib/hooks";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { Checkbox } from "@/components/ui/Checkbox";
import { useToast } from "@/components/ui/Feedback";
import type { UserProfile, LocationSettings } from "@/lib/types";
import { useT } from "@/lib/i18n/LanguageContext";
import { LANDING_COOKIE, LANDING_COOKIE_MAX_AGE } from "@/lib/landing";
import { cn } from "@/lib/utils";
import { PageHeaderSkeleton, FormSkeleton } from "../_components/Skeletons";

function SettingsForm({
  profile,
  initialEmail,
  onLogout,
}: {
  profile: UserProfile;
  initialEmail: string;
  onLogout: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const updateProfileMut = useUpdateOwnProfile();
  const { data: bizSettings, isLoading: settingsLoading } = useLocationSettings();
  const [firstName, setFirstName] = useState(profile.first_name ?? "");
  const [lastName, setLastName] = useState(profile.last_name ?? "");

  const handleSave = () => {
    updateProfileMut.mutate(
      { first_name: firstName.trim(), last_name: lastName.trim() },
      {
        onSuccess: () => toast(t("settings.profileUpdated"), "success"),
        onError: () => toast(t("settings.failedToSave")),
      }
    );
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-expresso">{t("settings.title")}</h1>
        <p className="text-expresso/60 mt-1">{t("settings.subtitle")}</p>
      </div>

      {/* Profile Card */}
      <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm p-6 space-y-6">
        <div className="flex items-center gap-4 pb-4 border-b border-warm-roast/10">
          <div className="w-14 h-14 shrink-0 rounded-full bg-warm-roast/10 flex items-center justify-center">
            <User className="w-7 h-7 text-expresso/40" />
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-expresso truncate">
              {firstName} {lastName}
            </p>
            <p className="text-sm text-expresso/60 truncate">{initialEmail}</p>
            <span className={`inline-flex items-center mt-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${
              profile.role === "admin"
                ? "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"
                : "bg-warm-roast/10 text-expresso/70"
            }`}>
              {profile.role === "admin" ? t("settings.roleAdmin") : t("settings.roleStaff")}
            </span>
          </div>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <Label className="mb-1 block">{t("settings.firstName")}</Label>
              <Input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            </div>
            <div>
              <Label className="mb-1 block">{t("settings.lastName")}</Label>
              <Input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label className="mb-1 block">{t("settings.email")}</Label>
            <Input
              type="email"
              value={initialEmail}
              disabled
            />
            <p className="text-xs text-expresso/40 mt-1">{t("settings.emailNote")}</p>
          </div>
        </div>

        <Button
          onClick={handleSave}
          isLoading={updateProfileMut.isPending}
          leftIcon={<Save className="w-4 h-4" />}
        >
          {t("settings.saveChanges")}
        </Button>
      </div>

      {/* Landing preference (admins only — staff always land on the floor) */}
      {profile.role === "admin" && <LandingPreferenceForm />}

      {/* Business & Tax (admins only) */}
      {profile.role === "admin" && !settingsLoading && (
        <BusinessSettingsForm settings={bizSettings ?? null} />
      )}

      {/* Danger Zone */}
      <div className="bg-card rounded-2xl border border-red-200 dark:border-red-900/30 shadow-sm p-6">
        <h3 className="font-semibold text-red-600 dark:text-red-400 mb-2">{t("settings.signOut")}</h3>
        <p className="text-sm text-expresso/60 mb-4">{t("settings.signOutDesc")}</p>
        <Button
          variant="danger"
          onClick={onLogout}
          leftIcon={<LogOut className="w-4 h-4" />}
        >
          {t("settings.signOut")}
        </Button>
      </div>
    </div>
  );
}

function readLandingCookie(): "admin" | "pos" {
  if (typeof document === "undefined") return "admin";
  const match = document.cookie.match(new RegExp(`(?:^|; )${LANDING_COOKIE}=([^;]*)`));
  return match?.[1] === "pos" ? "pos" : "admin";
}

/**
 * Sticky "where do I land after login" preference for admins, read by
 * app/page.tsx on every "/" visit. Takes effect immediately (no Save
 * button), same pattern as LanguageToggle — it's a device preference, not
 * a record that needs confirming. A cookie rather than localStorage
 * because app/page.tsx renders this decision on the server.
 */
function LandingPreferenceForm() {
  const t = useT();
  const [landing, setLanding] = useState<"admin" | "pos">(readLandingCookie);

  useEffect(() => {
    document.cookie = `${LANDING_COOKIE}=${landing}; path=/; max-age=${LANDING_COOKIE_MAX_AGE}; samesite=lax`;
  }, [landing]);

  return (
    <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm p-6 space-y-3">
      <div>
        <h2 className="font-semibold text-expresso">{t("settings.landingTitle")}</h2>
        <p className="text-sm text-expresso/60">{t("settings.landingSubtitle")}</p>
      </div>
      <div className="inline-flex rounded-lg border border-warm-roast/10 p-1 bg-muted/40">
        {(["admin", "pos"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setLanding(value)}
            className={cn(
              "px-4 py-2 rounded-md text-sm font-medium transition-colors",
              landing === value
                ? "bg-coffee-fruit text-white"
                : "text-expresso/70 hover:text-expresso"
            )}
          >
            {value === "admin" ? t("settings.landingAdmin") : t("settings.landingPos")}
          </button>
        ))}
      </div>
    </div>
  );
}

function BusinessSettingsForm({ settings }: { settings: LocationSettings | null }) {
  const t = useT();
  const toast = useToast();
  const updateMut = useUpdateLocationSettings();
  const [legalName, setLegalName] = useState(settings?.business_legal_name ?? "");
  const [taxId, setTaxId] = useState(settings?.tax_id ?? "");
  const [address, setAddress] = useState(settings?.address ?? "");
  const [phone, setPhone] = useState(settings?.phone ?? "");
  const [currency, setCurrency] = useState(settings?.currency ?? "CRC");
  const [taxRatePct, setTaxRatePct] = useState(
    String(((settings?.tax_rate ?? 0.13) * 100).toFixed(2)).replace(/\.00$/, "")
  );
  const [pricesIncludeTax, setPricesIncludeTax] = useState(
    settings?.prices_include_tax ?? true
  );
  const [tipEnabled, setTipEnabled] = useState(settings?.tip_enabled ?? false);
  const [tableServiceEnabled, setTableServiceEnabled] = useState(
    settings?.table_service_enabled ?? false
  );
  // Same fraction<->percent idiom as the IVA rate above.
  const [tableServiceRatePct, setTableServiceRatePct] = useState(
    String(((settings?.table_service_rate ?? 0.1) * 100).toFixed(2)).replace(/\.00$/, "")
  );
  const [receiptFooter, setReceiptFooter] = useState(settings?.receipt_footer ?? "");

  const handleSave = () => {
    const rate = Math.max(0, parseFloat(taxRatePct) || 0) / 100;
    const tableServiceRate = Math.min(1, Math.max(0, parseFloat(tableServiceRatePct) || 0) / 100);
    updateMut.mutate(
      {
        business_legal_name: legalName.trim() || null,
        tax_id: taxId.trim() || null,
        address: address.trim() || null,
        phone: phone.trim() || null,
        currency: currency.trim() || "CRC",
        tax_rate: rate,
        prices_include_tax: pricesIncludeTax,
        tip_enabled: tipEnabled,
        table_service_enabled: tableServiceEnabled,
        table_service_rate: tableServiceRate,
        receipt_footer: receiptFooter.trim() || null,
      },
      {
        onSuccess: () => toast(t("settings.businessSaved"), "success"),
        onError: () => toast(t("settings.failedToSave")),
      }
    );
  };

  return (
    <div className="bg-card rounded-2xl border border-warm-roast/10 shadow-sm p-6 space-y-6">
      <div className="flex items-center gap-3 pb-4 border-b border-warm-roast/10">
        <div className="w-12 h-12 shrink-0 rounded-full bg-warm-roast/10 flex items-center justify-center">
          <Store className="w-6 h-6 text-expresso/40" />
        </div>
        <div className="min-w-0">
          <h2 className="font-semibold text-expresso">{t("settings.businessTitle")}</h2>
          <p className="text-sm text-expresso/60">{t("settings.businessSubtitle")}</p>
        </div>
      </div>

      <div className="space-y-4">
        <div>
          <Label className="mb-1 block">{t("settings.legalName")}</Label>
          <Input type="text" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Dos Tazas S.A." />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="mb-1 block">{t("settings.taxId")}</Label>
            <Input type="text" value={taxId} onChange={(e) => setTaxId(e.target.value)} />
          </div>
          <div>
            <Label className="mb-1 block">{t("settings.phone")}</Label>
            <Input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </div>
        <div>
          <Label className="mb-1 block">{t("settings.address")}</Label>
          <Input type="text" value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="mb-1 block">{t("settings.ivaRate")}</Label>
            <Input type="number" inputMode="decimal" min={0} value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} />
          </div>
          <div>
            <Label className="mb-1 block">{t("settings.currency")}</Label>
            <Input type="text" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="CRC" />
          </div>
        </div>

        <label className="flex items-start gap-3 cursor-pointer pt-1">
          <Checkbox checked={pricesIncludeTax} onChange={(e) => setPricesIncludeTax(e.target.checked)} />
          <span className="text-sm text-expresso/80">
            <span className="font-medium text-expresso">{t("settings.pricesIncludeTax")}</span>
            <br />
            {t("settings.pricesIncludeTaxDesc")}
          </span>
        </label>

        <label className="flex items-start gap-3 cursor-pointer">
          <Checkbox checked={tipEnabled} onChange={(e) => setTipEnabled(e.target.checked)} />
          <span className="text-sm text-expresso/80">
            <span className="font-medium text-expresso">{t("settings.enableTips")}</span>
            <br />
            {t("settings.enableTipsDesc")}
          </span>
        </label>

        <label className="flex items-start gap-3 cursor-pointer">
          <Checkbox
            checked={tableServiceEnabled}
            onChange={(e) => setTableServiceEnabled(e.target.checked)}
          />
          <span className="text-sm text-expresso/80">
            <span className="font-medium text-expresso">{t("settings.enableTableService")}</span>
            <br />
            {t("settings.enableTableServiceDesc")}
          </span>
        </label>

        {tableServiceEnabled && (
          <div>
            <Label className="mb-1 block">{t("settings.tableServiceRate")}</Label>
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              value={tableServiceRatePct}
              onChange={(e) => setTableServiceRatePct(e.target.value)}
            />
          </div>
        )}

        <div>
          <Label className="mb-1 block">{t("settings.receiptFooter")}</Label>
          <Input type="text" value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} placeholder="¡Gracias por su visita!" />
        </div>
      </div>

      <Button onClick={handleSave} isLoading={updateMut.isPending} leftIcon={<Save className="w-4 h-4" />}>
        {t("settings.saveBusinessSettings")}
      </Button>
    </div>
  );
}

export default function SettingsPage() {
  const supabase = createClient();
  const { data: profile, isLoading } = useCurrentProfile();
  const [email, setEmail] = useState("");
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) {
        setEmail(user.email ?? "");
      }
      setAuthLoading(false);
    });
  }, [supabase.auth]);

  // The shared logout, not a bare signOut(): it refuses while queued
  // offline sales still need this session to sync, and wipes the cached
  // profile, the persisted query cache and the offline shell so the next
  // person on this device can't rehydrate this admin's data.
  const handleLogout = useLogout();

  if (isLoading || authLoading || !profile) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8 max-w-2xl">
        <PageHeaderSkeleton />
        <FormSkeleton />
      </div>
    );
  }

  return (
    <div className="animate-in fade-in-0 duration-200">
      <SettingsForm
        profile={profile}
        initialEmail={email}
        onLogout={handleLogout}
      />
    </div>
  );
}
