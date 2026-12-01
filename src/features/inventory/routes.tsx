import { lazy, Suspense, type ReactNode } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { LoadingState } from "./shared";
import "./i18n";
import "./i18n.api";

const Dashboard = lazy(() => import("./DashboardPage"));
const Trailers = lazy(() => import("./TrailersPage"));
const TrailerForm = lazy(() => import("./TrailerFormPage"));
const TrailerDetail = lazy(() => import("./TrailerDetailPage"));
const Models = lazy(() => import("./ModelsPages").then((m) => ({ default: m.ModelsListPage })));
const ModelNew = lazy(() => import("./ModelsPages").then((m) => ({ default: m.ModelNewPage })));
const ModelDetail = lazy(() => import("./ModelsPages").then((m) => ({ default: m.ModelDetailPage })));
const Maintenance = lazy(() => import("./MaintenancePage"));
const Customers = lazy(() => import("./CustomersPages").then((m) => ({ default: m.CustomersListPage })));
const CustomerNew = lazy(() => import("./CustomersPages").then((m) => ({ default: m.CustomerNewPage })));
const CustomerDetail = lazy(() => import("./CustomersPages").then((m) => ({ default: m.CustomerDetailPage })));
const Users = lazy(() => import("./UsersPage"));
const Settings = lazy(() => import("./SettingsPage"));
const ApiAdmin = lazy(() => import("./ApiAdminPage"));
const Audit = lazy(() => import("./AuditPage"));

type Guard = Omit<Parameters<typeof RequirePermission>[0], "children">;

const guarded = (guard: Guard, node: ReactNode) => (
  <RequirePermission {...guard}>
    <Suspense fallback={<LoadingState />}>{node}</Suspense>
  </RequirePermission>
);

const routes: RouteObject[] = [
  { path: "/", element: guarded({ module: "dashboard" }, <Dashboard />) },
  { path: "/inventory", element: guarded({ module: "trailers" }, <Trailers />) },
  { path: "/inventory/new", element: guarded({ module: "trailers", action: "edit" }, <TrailerForm />) },
  { path: "/inventory/:id", element: guarded({ module: "trailers" }, <TrailerDetail />) },
  { path: "/inventory/:id/edit", element: guarded({ module: "trailers", action: "edit" }, <TrailerForm />) },
  { path: "/models", element: guarded({ module: "models" }, <Models />) },
  { path: "/models/new", element: guarded({ module: "models", action: "edit" }, <ModelNew />) },
  { path: "/models/:id", element: guarded({ module: "models" }, <ModelDetail />) },
  { path: "/maintenance", element: guarded({ module: "maintenance" }, <Maintenance />) },
  { path: "/customers", element: guarded({ module: "customers" }, <Customers />) },
  { path: "/customers/new", element: guarded({ module: "customers", action: "edit" }, <CustomerNew />) },
  { path: "/customers/:id", element: guarded({ module: "customers" }, <CustomerDetail />) },
  { path: "/admin/users", element: guarded({ module: "users" }, <Users />) },
  { path: "/admin/settings", element: guarded({ module: "settings" }, <Settings />) },
  { path: "/admin/api", element: guarded({ module: "api" }, <ApiAdmin />) },
  { path: "/admin/audit", element: guarded({ flag: "audit.view" }, <Audit />) },
];

export default routes;
