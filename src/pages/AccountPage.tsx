import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { TotpSetupForm } from "@/components/TotpSetupForm";

function DisableTotp() {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.auth.totpDisable(password);
      toast.success(t("auth.totpDisabled"));
      setPassword("");
      await refresh();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("auth.totpDisableHelp")}</p>
      <div className="space-y-2">
        <Label htmlFor="disable-pw">{t("common.password")}</Label>
        <Input id="disable-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="max-w-xs" required />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" variant="destructive" disabled={busy}>{t("auth.totpDisable")}</Button>
    </form>
  );
}

export default function AccountPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl">{t("account.title")}</h1>
      <Card>
        <CardHeader><CardTitle className="text-base">{t("account.profile")}</CardTitle></CardHeader>
        <CardContent className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <span className="text-muted-foreground">{t("common.name")}</span><span>{user.name}</span>
          <span className="text-muted-foreground">{t("common.email")}</span><span>{user.email}</span>
          <span className="text-muted-foreground">{t("account.role")}</span><span>{user.roleName}</span>
          <span className="text-muted-foreground">{t("account.lastLogin")}</span><span>{formatDateTime(user.lastLoginAt)}</span>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">{t("auth.changePasswordTitle")}</CardTitle></CardHeader>
        <CardContent className="max-w-sm"><ChangePasswordForm /></CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-3 text-base">
            {t("account.twoFactor")}
            <Badge variant={user.totpEnabled ? "default" : "secondary"}>{user.totpEnabled ? t("account.twoFactorOn") : t("account.twoFactorOff")}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!user.totpEnabled ? <TotpSetupForm /> : user.requireTotp ? <p className="text-sm text-muted-foreground">{t("auth.totpRequiredByRole")}</p> : <DisableTotp />}
        </CardContent>
      </Card>
    </div>
  );
}
