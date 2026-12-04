import { lazy, Suspense } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { LoadingState } from "../inventory/shared";
import "./i18n";

const Backup = lazy(() => import("./BackupPage"));

const routes: RouteObject[] = [
  {
    path: "/admin/backup",
    element: (
      <RequirePermission module="backup">
        <Suspense fallback={<LoadingState />}><Backup /></Suspense>
      </RequirePermission>
    ),
  },
];

export default routes;
