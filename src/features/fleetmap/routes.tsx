import { lazy, Suspense } from "react";
import type { RouteObject } from "react-router-dom";
import { RequirePermission } from "@/components/RequirePermission";
import { LoadingState } from "../inventory/shared";
import "./i18n";

// Leaflet is heavy: only this lazy chunk (the Carte page) loads it, never the public booking page.
const FleetMap = lazy(() => import("./FleetMapPage"));

const routes: RouteObject[] = [
  { path: "/map", element: <RequirePermission module="fleet_map" action="view"><Suspense fallback={<LoadingState />}><FleetMap /></Suspense></RequirePermission> },
];

export default routes;
