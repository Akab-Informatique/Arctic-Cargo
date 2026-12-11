import { lazy, Suspense } from "react";
import { Navigate, Outlet, useLocation, useRoutes } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthProvider, useAuth } from "@/lib/auth";
import AppLayout from "@/layouts/AppLayout";
import LoginPage from "@/pages/LoginPage";
import AccountPage from "@/pages/AccountPage";
import MyClaudeConnectionsPage from "@/features/claude/MyClaudeConnectionsPage";
import NotFound from "@/pages/NotFound";
import { ForcedChangePassword, ForcedTotpSetup } from "@/pages/ForcedPages";
import inventoryRoutes from "@/features/inventory/routes";
import calendarRoutes from "@/features/calendar/routes";
import bookingRoutes from "@/features/booking/routes";
import pricingRoutes from "@/features/pricing/routes";
import backupRoutes from "@/features/backup/routes";
import marketingRoutes from "@/features/marketing/routes";
import fleetMapRoutes from "@/features/fleetmap/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";

/** Guard: login required, then forced password change, then forced 2FA setup. */
function RequireAuth() {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  if (loading) return <div className="flex min-h-screen items-center justify-center text-muted-foreground">{t("common.loading")}</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (user.mustChangePassword) return <ForcedChangePassword />;
  if (user.requireTotp && !user.totpEnabled) return <ForcedTotpSetup />;
  return <Outlet />;
}

const ClaudeConsentPage = lazy(() => import("@/features/claude/ClaudeConsentPage"));
const fallback = <div className="flex min-h-screen items-center justify-center text-muted-foreground" role="status">…</div>;

function PortalRoutes() {
  return useRoutes([
    { path: "/login", element: <LoginPage /> },
    {
      element: <RequireAuth />,
      children: [
        { path: "/autoriser-connexion", element: <Suspense fallback={fallback}><ClaudeConsentPage /></Suspense> },
        {
          element: <AppLayout />,
          children: [
            ...inventoryRoutes,
            ...calendarRoutes,
            ...bookingRoutes,
            ...pricingRoutes,
            ...backupRoutes,
            ...marketingRoutes,
            ...fleetMapRoutes,
            { path: "/account", element: <AccountPage /> },
            { path: "/mes-connexions-claude", element: <MyClaudeConnectionsPage /> },
            { path: "*", element: <NotFound /> },
          ],
        },
      ],
    },
  ]);
}

/** Staff portal: auth, layout, toasts. Loaded as one lazy chunk so the public pages never download it. */
export default function PortalApp() {
  return (
    <TooltipProvider delayDuration={200}>
      <AuthProvider>
        <PortalRoutes />
        <Toaster position="bottom-right" richColors closeButton />
      </AuthProvider>
    </TooltipProvider>
  );
}
