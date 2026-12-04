import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { TotpSetupForm } from "@/components/TotpSetupForm";

function Shell({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  const { t } = useTranslation();
  const { logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="-mx-6 -mt-6 mb-2 flex items-center justify-center rounded-t-xl bg-navy px-6 py-5"><img src="/logo.png" alt="Arctic Cargo" className="h-14 w-auto" /></div>
          <CardTitle className="text-xl">{title}</CardTitle>
          <p className="text-sm text-muted-foreground">{help}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {children}
          <Button variant="ghost" size="sm" onClick={() => void logout()}>
            <LogOut className="size-4" /> {t("header.logout")}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

export function ForcedChangePassword() {
  const { t } = useTranslation();
  return (
    <Shell title={t("auth.changePasswordTitle")} help={t("auth.changePasswordForced")}>
      <ChangePasswordForm />
    </Shell>
  );
}

export function ForcedTotpSetup() {
  const { t } = useTranslation();
  return (
    <Shell title={t("auth.totpSetupTitle")} help={t("auth.totpSetupForced")}>
      <TotpSetupForm />
    </Shell>
  );
}
