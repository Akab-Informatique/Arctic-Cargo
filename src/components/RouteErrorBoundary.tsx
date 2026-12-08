import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { currentLocale } from "@/i18n";

const TEXT = {
  fr: { title: "Une erreur est survenue", body: "Cette page n'a pas pu s'afficher. Rechargez la page ; si le problème persiste, contactez l'administrateur.", reload: "Recharger", detail: "Détail technique" },
  en: { title: "Something went wrong", body: "This page could not be displayed. Reload the page; if the problem persists, contact the administrator.", reload: "Reload", detail: "Technical details" },
};

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("Route crashed", error, info.componentStack); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const t = TEXT[currentLocale() === "en" ? "en" : "fr"];
    return (
      <div role="alert" className="mx-auto flex max-w-xl flex-col items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-6">
        <h1 className="text-xl">{t.title}</h1>
        <p className="text-sm">{t.body}</p>
        <Button type="button" onClick={() => window.location.reload()}>{t.reload}</Button>
        <details className="text-xs text-muted-foreground"><summary>{t.detail}</summary><pre className="mt-2 whitespace-pre-wrap">{error.message}</pre></details>
      </div>
    );
  }
}

/** Catches render crashes (and failed lazy chunks) of the page below; resets when the route changes. */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary key={pathname}>{children}</Boundary>;
}
