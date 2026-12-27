"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Coffee, MonitorPlay, LogOut, UserCircle } from "lucide-react";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { LanguageToggle } from "@/components/ui/LanguageToggle";
import { useT } from "@/lib/i18n/LanguageContext";
import { initSyncEngine } from "@/lib/offline/sync";
import { useLogout, useParkedOrders } from "@/lib/hooks";
import { useOutbox } from "@/lib/offline/useOutbox";
import { OfflineBanner } from "@/components/OfflineBanner";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";
import { useScrollIntoViewOnFocus } from "@/lib/useScrollIntoViewOnFocus";

export default function POSNav({
  children,
  isAdmin,
}: {
  children: React.ReactNode;
  isAdmin: boolean;
}) {
  const t = useT();
  const pathname = usePathname();
  const qc = useQueryClient();
  const { pendingCount, failedCount } = useOutbox();
  const { data: parkedOrders = [] } = useParkedOrders();
  const handleLogout = useLogout();

  useEffect(() => {
    initSyncEngine(qc);
  }, [qc]);

  useScrollIntoViewOnFocus();

  const badgeCount = failedCount > 0 ? failedCount : pendingCount;
  const pendingBadge = badgeCount > 0 && (
    <span
      className={`inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-xs font-bold ${
        failedCount > 0
          ? "bg-red-500 text-white"
          : "bg-amber-500 text-white"
      }`}
    >
      {badgeCount}
    </span>
  );

  // Orders sitting on the Counter waiting to be paid. Kept visually
  // distinct from the amber/red sync badge above and never merged into one
  // number — "3 unsynced" and "3 waiting to be charged" mean very
  // different things, and only one of them is a problem.
  const waitingCount = parkedOrders.length;
  const waitingBadge = waitingCount > 0 && (
    <span
      title={t("nav.ordersWaiting", { n: waitingCount })}
      className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-xs font-bold bg-coffee-fruit text-white"
    >
      {waitingCount}
    </span>
  );

  return (
    <div className="flex flex-col h-app bg-background overflow-hidden pl-safe pr-safe">
      <ServiceWorkerRegistrar />
      {/* Top Navigation Bar */}
      <header className="h-16 flex items-center justify-between px-4 sm:px-6 bg-card border-b border-warm-roast/10 shrink-0 shadow-sm z-10">
        <div className="flex items-center gap-2">
          <div className="bg-coffee-fruit p-2 rounded-md">
            <Coffee className="w-5 h-5 text-white" />
          </div>
          <span className="font-bold text-lg hidden sm:block tracking-tight text-expresso">
            {t("nav.appName")}
          </span>
        </div>

        {/* View Toggle (Desktop/Tablet) */}
        <div className="hidden sm:flex bg-warm-roast/10 p-1 rounded-lg">
          <Link
            href="/pos/floor"
            className={`flex items-center gap-2 px-4 min-h-[44px] rounded-md text-sm font-medium transition-colors ${
              pathname === "/pos/floor"
                ? "bg-card shadow-sm text-expresso"
                : "text-expresso/60 hover:text-expresso"
            }`}
          >
            <Coffee className="w-4 h-4" />
            {t("nav.floorView")}
          </Link>
          <Link
            href="/pos/counter"
            className={`flex items-center gap-2 px-4 min-h-[44px] rounded-md text-sm font-medium transition-colors ${
              pathname === "/pos/counter"
                ? "bg-card shadow-sm text-expresso"
                : "text-expresso/60 hover:text-expresso"
            }`}
          >
            <MonitorPlay className="w-4 h-4" />
            {t("nav.counterView")}
            {waitingBadge}
            {pendingBadge}
          </Link>
        </div>

        <div className="flex items-center gap-3">
          {/* Not only for staff accounts: the till often runs on the admin's. */}
          <Link
            href="/staff"
            className="hidden sm:flex items-center min-h-[44px] text-sm font-medium text-expresso/60 hover:text-expresso"
          >
            {t("nav.team")}
          </Link>
          {isAdmin && (
            <Link
              href="/admin"
              className="hidden sm:flex items-center min-h-[44px] text-sm font-medium text-expresso/60 hover:text-expresso"
            >
              {t("nav.admin")}
            </Link>
          )}
          <div className="h-8 w-px bg-warm-roast/20 hidden sm:block"></div>
          <LanguageToggle />
          <ThemeToggle />
          <button
            onClick={handleLogout}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg text-expresso/60 hover:text-red-600 hover:bg-warm-roast/10 transition-colors"
            title={t("nav.logOut")}
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <OfflineBanner />

      {/* Main Content Area */}
      <main className="flex-1 overflow-hidden relative">
        {children}
      </main>

      {/* Mobile Bottom Navigation. The safe-area inset has to sit *outside*
          the h-16 tab row: putting `pb-safe` on the same box as a fixed
          height makes the home indicator's ~34px eat into the 64px instead
          of adding below it, crushing the icon+label stack (iPhone 17 Pro).
          So the nav is the padded shell and the row keeps its own height. */}
      <nav className="sm:hidden bg-card border-t border-warm-roast/10 shrink-0 pb-safe">
        <div className="h-16 flex items-stretch justify-around">
          <Link
            href="/pos/floor"
            className={`flex flex-col items-center justify-center w-full gap-1 transition-colors ${
              pathname === "/pos/floor" ? "text-expresso" : "text-expresso/60"
            }`}
          >
            <Coffee className="w-5 h-5" />
            <span className="text-xs font-medium">{t("nav.floor")}</span>
          </Link>
          <Link
            href="/pos/counter"
            className={`relative flex flex-col items-center justify-center w-full gap-1 transition-colors ${
              pathname === "/pos/counter" ? "text-expresso" : "text-expresso/60"
            }`}
          >
            <span className="relative">
              <MonitorPlay className="w-5 h-5" />
              {waitingCount > 0 && (
                <span className="absolute -bottom-1 -left-2 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold bg-coffee-fruit text-white">
                  {waitingCount}
                </span>
              )}
              {badgeCount > 0 && (
                <span
                  className={`absolute -top-1.5 -right-2 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold ${
                    failedCount > 0 ? "bg-red-500 text-white" : "bg-amber-500 text-white"
                  }`}
                >
                  {badgeCount}
                </span>
              )}
            </span>
            <span className="text-xs font-medium">{t("nav.counter")}</span>
          </Link>
          <Link
            href="/staff"
            className="flex flex-col items-center justify-center w-full gap-1 text-expresso/60 hover:text-expresso transition-colors"
          >
            <ClipboardList className="w-5 h-5" />
            <span className="text-xs font-medium">{t("nav.team")}</span>
          </Link>
          {isAdmin && (
            <Link
              href="/admin"
              className="flex flex-col items-center justify-center w-full gap-1 text-expresso/60 hover:text-expresso transition-colors"
            >
              <UserCircle className="w-5 h-5" />
              <span className="text-xs font-medium">{t("nav.admin")}</span>
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}
