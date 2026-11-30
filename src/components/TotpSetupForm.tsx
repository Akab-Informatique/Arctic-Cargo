import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Starts 2FA setup (QR code), then confirms with a code. */
export function TotpSetupForm({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    try {
      setSetup(await api.auth.totpSetup());
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }

  async function enable(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.auth.totpEnable(code.trim());
      toast.success(t("auth.totpEnabled"));
      await refresh();
      onDone?.();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }

  if (!setup) {
    return (
      <div className="space-y-3">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={start} disabled={busy}>{t("auth.totpStart")}</Button>
      </div>
    );
  }
  return (
    <form onSubmit={enable} className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("auth.totpScan")}</p>
      <img src={setup.qrDataUrl} alt="QR" className="size-48 rounded-md border bg-white p-2" />
      <p className="text-xs text-muted-foreground">
        {t("auth.totpSecret")}: <code className="select-all break-all">{setup.secret}</code>
      </p>
      <div className="space-y-2">
        <Label htmlFor="totp-code">{t("common.code")}</Label>
        <Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="max-w-40 tracking-widest" required />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || code.length < 6}>{t("auth.totpEnable")}</Button>
    </form>
  );
}
