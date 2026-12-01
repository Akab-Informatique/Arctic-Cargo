import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { Skeleton } from "@/components/ui/skeleton";
import "./i18n";

const BookingRequestsPage = lazy(() => import("./BookingRequestsPage"));
const BookingRequestDetailPage = lazy(() => import("./BookingRequestDetailPage"));

const lazyEl = (el: ReactNode) => <Suspense fallback={<Skeleton className="h-64 w-full" />}>{el}</Suspense>;

const routes: RouteObject[] = [
  { path: "/booking-requests", element: <RequirePermission module="booking_requests" action="view">{lazyEl(<BookingRequestsPage />)}</RequirePermission> },
  { path: "/booking-requests/:id", element: <RequirePermission module="booking_requests" action="view">{lazyEl(<BookingRequestDetailPage />)}</RequirePermission> },
];

export default routes;
