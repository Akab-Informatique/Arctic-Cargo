import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { Skeleton } from "@/components/ui/skeleton";
import "./i18n";

const PricingPage = lazy(() => import("./PricingPage"));

const lazyEl = (el: ReactNode) => <Suspense fallback={<Skeleton className="h-64 w-full" />}>{el}</Suspense>;

const routes: RouteObject[] = [
  { path: "/pricing", element: <RequirePermission module="pricing" action="view">{lazyEl(<PricingPage />)}</RequirePermission> },
];

export default routes;
