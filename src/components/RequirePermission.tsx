import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ShieldAlert } from "lucide-react";
import type { PermAction, PermFlag, PermModule } from "@shared/permissions";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";

export function AccessDenied() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-4 py-24 text-center">
      <ShieldAlert className="size-12 text-muted-foreground" />
      <h1 className="text-2xl">{t("errors.denied")}</h1>
      <p className="text-muted-foreground">{t("errors.deniedHelp")}</p>
      <Button asChild><Link to="/">{t("errors.home")}</Link></Button>
    </div>
  );
}

/** Route wrapper: <RequirePermission module="trailers" action="edit"><Page/></RequirePermission> */
export function RequirePermission({ module, action = "view", flag, children }: {
  module?: PermModule;
  action?: PermAction;
  flag?: PermFlag;
  children: ReactNode;
}) {
  const can = useCan();
  const ok = flag ? can.flag(flag) : module ? can(module, action) : true;
  return ok ? <>{children}</> : <AccessDenied />;
}
