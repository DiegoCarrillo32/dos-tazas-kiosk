"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { CheckCircle2, Eye, EyeOff, Link2Off, Loader2, WifiOff } from "lucide-react";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Label } from "@/components/ui/Label";
import { useT } from "@/lib/i18n/LanguageContext";
import {
  acceptInvitation,
  fetchInvitation,
  InvitationError,
  type InvitationDetails,
} from "@/lib/staffInvitations";

type PasswordForm = { password: string; confirm: string };
type View = "loading" | "offline" | "invalid" | "form" | "done";

const readToken = () => window.location.hash.slice(1);

export default function InvitationPage() {
  const t = useT();
  const router = useRouter();
  const [view, setView] = useState<View>("loading");
  const [invitation, setInvitation] = useState<InvitationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PasswordForm>();

  const load = useCallback(() => {
    fetchInvitation(readToken()).then(
      (found) => {
        setInvitation(found);
        setView(found ? "form" : "invalid");
      },
      () => setView("offline")
    );
  }, []);

  useEffect(load, [load]);

  const onSubmit = async ({ password }: PasswordForm) => {
    if (!invitation) return;
    setError(null);
    try {
      await acceptInvitation(readToken(), invitation.email, password);
      setView("done");
    } catch (err) {
      const code = err instanceof InvitationError ? err.message : "";
      if (code === "invitation_invalid") setView("invalid");
      else if (code === "weak_password") setError(t("invitation.weakPassword"));
      else if (code === "email_taken" || code === "account_exists") setError(t("invitation.emailTaken"));
      else setError(t("invitation.failed"));
    }
  };

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword((prev) => !prev)}
      aria-label={showPassword ? t("login.hidePassword") : t("login.showPassword")}
      className="flex h-9 w-9 items-center justify-center rounded-md text-expresso/40 hover:text-expresso/70 focus:outline-none focus:ring-2 focus:ring-coffee-fruit/30"
    >
      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  );

  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-background">
      <div className="w-full max-w-md bg-card rounded-2xl shadow-lg shadow-warm-roast/5 border border-warm-roast/10 p-6 sm:p-8">
        {view === "loading" && (
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-expresso/40" />
        )}

        {view === "offline" && (
          <Message icon={<WifiOff className="h-8 w-8" />} body={t("invitation.offline")}>
            <Button
              className="w-full"
              onClick={() => {
                setView("loading");
                load();
              }}
            >
              {t("invitation.retry")}
            </Button>
          </Message>
        )}

        {view === "invalid" && (
          <Message
            icon={<Link2Off className="h-8 w-8" />}
            title={t("invitation.invalidTitle")}
            body={t("invitation.invalidBody")}
          />
        )}

        {view === "form" && invitation && (
          <>
            <h1 className="text-2xl font-heading text-center text-expresso">
              {t("invitation.title", { name: invitation.first_name })}
            </h1>
            <p className="mt-2 mb-6 text-center text-sm text-expresso/60">
              {t("invitation.subtitle", { location: invitation.location })}
            </p>

            {error && (
              <div role="alert" className="mb-4 p-3 bg-destructive/10 text-destructive rounded-lg text-sm">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">{t("login.email")}</Label>
                {/* Read-only: the link only works for this email. */}
                <Input id="email" type="email" value={invitation.email} readOnly autoComplete="username" className="bg-muted" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="password">{t("invitation.password")}</Label>
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  {...register("password", {
                    validate: (value) => value.length >= 8 || t("invitation.minLength"),
                  })}
                  error={errors.password?.message}
                  rightElement={passwordToggle}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirm">{t("invitation.confirmPassword")}</Label>
                <Input
                  id="confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  {...register("confirm", {
                    validate: (value, form) => value === form.password || t("invitation.mismatch"),
                  })}
                  error={errors.confirm?.message}
                />
              </div>
              <Button type="submit" isLoading={isSubmitting} className="mt-2 w-full">
                {t("invitation.submit")}
              </Button>
            </form>
          </>
        )}

        {view === "done" && invitation && (
          <Message
            icon={<CheckCircle2 className="h-8 w-8" />}
            title={t("invitation.doneTitle")}
            body={t("invitation.doneBody", { email: invitation.email })}
          >
            <Button className="w-full" onClick={() => router.push("/login")}>
              {t("invitation.goToLogin")}
            </Button>
          </Message>
        )}
      </div>
    </main>
  );
}

function Message({
  icon,
  title,
  body,
  children,
}: {
  icon: React.ReactNode;
  title?: string;
  body: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="rounded-full bg-warm-roast/10 p-4 text-expresso/60">{icon}</div>
      {title && <h1 className="text-2xl font-heading text-expresso">{title}</h1>}
      <p className="text-sm text-expresso/70">{body}</p>
      {children}
    </div>
  );
}
