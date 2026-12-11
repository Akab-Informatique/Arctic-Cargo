import { lazy, Suspense } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { LoadingState } from "../inventory/shared";
import "./i18n";

const Marketing = lazy(() => import("./MarketingPage"));

const routes: RouteObject[] = [
  { path: "/marketing", element: <RequirePermission module="marketing" action="view"><Suspense fallback={<LoadingState />}><Marketing /></Suspense></RequirePermission> },
];

export default routes;
