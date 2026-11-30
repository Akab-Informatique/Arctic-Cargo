import type { RouteObject } from "react-router-dom";
import { PagePlaceholder } from "@/components/PagePlaceholder";

// Placeholders: the inventory agent replaces these elements (use lazy imports, <Can>/useCan/RequirePermission).
const page = (titleKey: string) => <PagePlaceholder titleKey={titleKey} />;

const routes: RouteObject[] = [
  { path: "/", element: page("pages.dashboard") },
  { path: "/inventory", element: page("pages.inventory") },
  { path: "/inventory/new", element: page("pages.inventoryNew") },
  { path: "/inventory/:id", element: page("pages.inventoryDetail") },
  { path: "/inventory/:id/edit", element: page("pages.inventoryEdit") },
  { path: "/models", element: page("pages.models") },
  { path: "/models/new", element: page("pages.modelsNew") },
  { path: "/models/:id", element: page("pages.modelsDetail") },
  { path: "/maintenance", element: page("pages.maintenance") },
  { path: "/customers", element: page("pages.customers") },
  { path: "/customers/new", element: page("pages.customersNew") },
  { path: "/customers/:id", element: page("pages.customersDetail") },
  { path: "/admin/users", element: page("pages.adminUsers") },
  { path: "/admin/settings", element: page("pages.adminSettings") },
  { path: "/admin/audit", element: page("pages.adminAudit") },
];

export default routes;
