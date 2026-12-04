import { useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { setLocale, currentLocale } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Angular ice-shard motif: pale / ice blue polygons on navy, kept low-contrast. */
function Shards() {
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
      <polygon points="0,0 420,0 0,360" fill="#67B1E2" opacity="0.10" />
      <polygon points="0,0 250,0 0,170" fill="#C0DFF3" opacity="0.08" />
      <polygon points="1200,800 700,800 1200,330" fill="#67B1E2" opacity="0.12" />
      <polygon points="1200,800 930,800 1200,560" fill="#C0DFF3" opacity="0.10" />
      <polygon points="1200,0 1000,0 1200,230" fill="#67B1E2" opacity="0.07" />
      <polygon points="0,800 330,800 0,610" fill="#C0DFF3" opacity="0.06" />
      <polygon points="560,800 760,800 660,610" fill="#67B1E2" opacity="0.05" />
    </svg>
  );
}

export default function LoginPage() {
  const { t } = useTranslation();
  const { user, login, verifyTotp } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "totp">("password");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from !== "/login" ? from : "/"} replace />;
  }

  async function submitPassword(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await login(email.trim(), password);
      if (r.mfaRequired) setStep("totp");
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      await verifyTotp(code.trim());
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }

  const lng = currentLocale();
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-navy p-4">
      <Shards />
      <button
        type="button"
        onClick={() => setLocale(lng === "fr" ? "en" : "fr")}
        className="absolute right-4 top-4 z-10 min-h-10 rounded-md border border-white/30 px-3 py-1 text-xs font-medium text-white hover:bg-white/10"
      >
        {lng === "fr" ? "EN" : "FR"}
      </button>
      <div className="relative z-10 w-full max-w-sm rounded-xl bg-card p-8 shadow-2xl ring-1 ring-white/10">
        <div className="-mx-8 -mt-8 mb-6 flex items-center justify-center rounded-t-xl bg-navy px-6 py-6"><img src="/logo.png" alt="Arctic Cargo" className="h-16 w-auto" /></div>
        <p className="mb-6 text-center text-sm text-muted-foreground">{t("login.subtitle")}</p>
        {step === "password" ? (
          <form onSubmit={submitPassword} className="space-y-4">
            <h1 className="text-center text-lg">{t("login.title")}</h1>
            <div className="space-y-2">
              <Label htmlFor="email">{t("login.email")}</Label>
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{t("login.submit")}</Button>
          </form>
        ) : (
          <form onSubmit={submitCode} className="space-y-4">
            <h1 className="text-center text-lg">{t("login.totpTitle")}</h1>
            <p className="text-sm text-muted-foreground">{t("login.totpHelp")}</p>
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              className="text-center text-lg tracking-[0.4em]" aria-label={t("common.code")} required autoFocus />
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || code.length < 6}>{t("login.totpSubmit")}</Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => { setStep("password"); setCode(""); setError(""); }}>
              {t("login.totpBack")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
