import { BrowserRouter, Navigate, Outlet, useLocation, useRoutes } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthProvider, useAuth } from "@/lib/auth";
import AppLayout from "@/layouts/AppLayout";
import LoginPage from "@/pages/LoginPage";
import AccountPage from "@/pages/AccountPage";
import NotFound from "@/pages/NotFound";
import { ForcedChangePassword, ForcedTotpSetup } from "@/pages/ForcedPages";
import inventoryRoutes from "@/features/inventory/routes";
import calendarRoutes from "@/features/calendar/routes";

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

function AppRoutes() {
  return useRoutes([
    { path: "/login", element: <LoginPage /> },
    {
      element: <RequireAuth />,
      children: [
        {
          element: <AppLayout />,
          children: [
            ...inventoryRoutes,
            ...calendarRoutes,
            { path: "/account", element: <AccountPage /> },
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
