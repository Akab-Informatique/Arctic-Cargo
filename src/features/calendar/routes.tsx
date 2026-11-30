import type { RouteObject } from "react-router-dom";
import { PagePlaceholder } from "@/components/PagePlaceholder";

// Placeholders: the calendar agent replaces these elements (use lazy imports, <Can>/useCan/RequirePermission).
const page = (titleKey: string) => <PagePlaceholder titleKey={titleKey} />;

const routes: RouteObject[] = [
  { path: "/calendar", element: page("pages.calendar") },
  { path: "/agenda", element: page("pages.agenda") },
  { path: "/rentals/new", element: page("pages.rentalsNew") },
  { path: "/rentals/:id", element: page("pages.rentalsDetail") },
  { path: "/rentals/:id/edit", element: page("pages.rentalsEdit") },
];

export default routes;
