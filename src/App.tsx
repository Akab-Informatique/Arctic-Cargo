import { lazy, Suspense } from "react";
import { BrowserRouter, useRoutes } from "react-router-dom";

const PortalApp = lazy(() => import("@/PortalApp"));
const PublicBookingPage = lazy(() => import("@/features/public/PublicBookingPage"));
const ConditionsPage = lazy(() => import("@/features/public/ConditionsPage"));
const PaymentResultPage = lazy(() => import("@/features/public/PaymentResultPage"));
const CustomerAccountPage = lazy(() => import("@/features/account/CustomerAccountPages").then((m) => ({ default: m.CustomerAccountPage })));
const CustomerSignInPage = lazy(() => import("@/features/account/CustomerAccountPages").then((m) => ({ default: m.CustomerSignInPage })));
const UnsubscribePage = lazy(() => import("@/features/account/UnsubscribePage"));
const SigningPage = lazy(() => import("@/features/signing/SigningPage"));
const publicFallback = <div className="flex min-h-screen items-center justify-center text-muted-foreground" role="status">…</div>;

function AppRoutes() {
  return useRoutes([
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
    { path: "/compte", element: <Suspense fallback={publicFallback}><CustomerAccountPage lang="fr" /></Suspense> },
    { path: "/compte/connexion", element: <Suspense fallback={publicFallback}><CustomerSignInPage lang="fr" /></Suspense> },
    { path: "/my-account", element: <Suspense fallback={publicFallback}><CustomerAccountPage lang="en" /></Suspense> },
    { path: "/my-account/signin", element: <Suspense fallback={publicFallback}><CustomerSignInPage lang="en" /></Suspense> },
    { path: "/desabonnement", element: <Suspense fallback={publicFallback}><UnsubscribePage lang="fr" /></Suspense> },
    { path: "/unsubscribe", element: <Suspense fallback={publicFallback}><UnsubscribePage lang="en" /></Suspense> },
    { path: "*", element: <Suspense fallback={publicFallback}><PortalApp /></Suspense> },
  ]);
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
