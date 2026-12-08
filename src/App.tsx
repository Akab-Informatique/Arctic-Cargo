import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, useLocation, useRoutes } from "react-router-dom";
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
const PublicBookingPage = lazy(() => import("@/features/public/PublicBookingPage"));
const ConditionsPage = lazy(() => import("@/features/public/ConditionsPage"));
const PaymentResultPage = lazy(() => import("@/features/public/PaymentResultPage"));
const SigningPage = lazy(() => import("@/features/signing/SigningPage"));
const publicFallback = <div className="flex min-h-screen items-center justify-center text-muted-foreground" role="status">…</div>;

function AppRoutes() {
  return useRoutes([
    { path: "/login", element: <LoginPage /> },
    { path: "/reserver", element: <Suspense fallback={publicFallback}><PublicBookingPage lang="fr" /></Suspense> },
    { path: "/book", element: <Suspense fallback={publicFallback}><PublicBookingPage lang="en" /></Suspense> },
    { path: "/conditions", element: <Suspense fallback={publicFallback}><ConditionsPage lang="fr" /></Suspense> },
    { path: "/terms", element: <Suspense fallback={publicFallback}><ConditionsPage lang="en" /></Suspense> },
    { path: "/paiement/merci", element: <Suspense fallback={publicFallback}><PaymentResultPage result="thanks" lang="fr" /></Suspense> },
    { path: "/paiement/annule", element: <Suspense fallback={publicFallback}><PaymentResultPage result="cancelled" lang="fr" /></Suspense> },
    { path: "/payment/thanks", element: <Suspense fallback={publicFallback}><PaymentResultPage result="thanks" lang="en" /></Suspense> },
    { path: "/payment/cancelled", element: <Suspense fallback={publicFallback}><PaymentResultPage result="cancelled" lang="en" /></Suspense> },
    { path: "/signer/:token", element: <Suspense fallback={publicFallback}><SigningPage lang="fr" /></Suspense> },
    { path: "/sign/:token", element: <Suspense fallback={publicFallback}><SigningPage lang="en" /></Suspense> },
    {
      element: <RequireAuth />,
      children: [
        { path: "/autoriser-connexion", element: <Suspense fallback={publicFallback}><ClaudeConsentPage /></Suspense> },
        {
          element: <AppLayout />,
          children: [
            ...inventoryRoutes,
            ...calendarRoutes,
            ...bookingRoutes,
            ...pricingRoutes,
            ...backupRoutes,
            { path: "/account", element: <AccountPage /> },
            { path: "/mes-connexions-claude", element: <MyClaudeConnectionsPage /> },
            { path: "*", element: <NotFound /> },
          ],
        },
      ],
    },
  ]);
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}
