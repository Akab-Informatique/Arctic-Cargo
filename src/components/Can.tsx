import type { ReactNode } from "react";
import type { PermAction, PermFlag, PermModule } from "@shared/permissions";
import { useCan } from "@/lib/auth";

/** Renders children only when the user has `module.action` (or the `flag`). */
export function Can({ module, action, flag, children, fallback = null }: {
  module?: PermModule;
  action?: PermAction;
  flag?: PermFlag;
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const can = useCan();
  const ok = flag ? can.flag(flag) : module && action ? can(module, action) : false;
  return <>{ok ? children : fallback}</>;
}
