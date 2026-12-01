import { lazy, Suspense } from "react";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { Skeleton } from "@/components/ui/skeleton";
import "./i18n";

const CalendarPage = lazy(() => import("./CalendarPage"));
const AvailabilityPage = lazy(() => import("./AvailabilityPage"));
const AgendaPage = lazy(() => import("./AgendaPage"));
const RentalForm = lazy(() => import("./RentalForm"));
const RentalDetail = lazy(() => import("./RentalDetail"));

const lazyEl = (el: ReactNode) => <Suspense fallback={<Skeleton className="h-64 w-full" />}>{el}</Suspense>;

const routes: RouteObject[] = [
  { path: "/calendar", element: <RequirePermission module="calendar" action="view">{lazyEl(<CalendarPage />)}</RequirePermission> },
  { path: "/availability", element: <RequirePermission module="calendar" action="view">{lazyEl(<AvailabilityPage />)}</RequirePermission> },
  { path: "/agenda", element: <RequirePermission module="agenda" action="view">{lazyEl(<AgendaPage />)}</RequirePermission> },
  { path: "/rentals/new", element: <RequirePermission module="rentals" action="edit">{lazyEl(<RentalForm />)}</RequirePermission> },
  { path: "/rentals/:id", element: <RequirePermission module="rentals" action="view">{lazyEl(<RentalDetail />)}</RequirePermission> },
  { path: "/rentals/:id/edit", element: <RequirePermission module="rentals" action="edit">{lazyEl(<RentalForm />)}</RequirePermission> },
];

export default routes;
