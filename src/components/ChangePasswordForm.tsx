import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PASSWORD_MIN_LENGTH } from "@shared/permissions";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError("");
    if (next.length < PASSWORD_MIN_LENGTH) return setError(t("auth.passwordMin", { min: PASSWORD_MIN_LENGTH }));
    if (next !== confirm) return setError(t("auth.passwordMismatch"));
    setBusy(true);
    try {
      await api.auth.changePassword(current, next);
      toast.success(t("auth.passwordChanged"));
      setCurrent(""); setNext(""); setConfirm("");
      await refresh();
      onDone?.();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="pw-current">{t("auth.currentPassword")}</Label>
        <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="pw-new">{t("auth.newPassword")}</Label>
        <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        <p className="text-xs text-muted-foreground">{t("auth.passwordMin", { min: PASSWORD_MIN_LENGTH })}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="pw-confirm">{t("auth.confirmPassword")}</Label>
        <Input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{t("common.save")}</Button>
    </form>
  );
}
