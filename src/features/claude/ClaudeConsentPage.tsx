import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import "./i18n.claude";

export default function ClaudeConsentPage() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const params = Object.fromEntries(sp.entries());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const q = useQuery({ queryKey: ["claude-consent", sp.toString()], queryFn: () => api.claude.consentInfo(params), retry: false });

  async function decide(approve: boolean) {
    setBusy(true);
    setError("");
    try {
      const r = await api.claude.consent({
        client_id: params.client_id ?? "", redirect_uri: params.redirect_uri ?? "", code_challenge: params.code_challenge ?? "",
        code_challenge_method: params.code_challenge_method ?? "", state: params.state ?? "",
        ...(params.scope ? { scope: params.scope } : {}), ...(params.resource ? { resource: params.resource } : {}), approve,
      });
      window.location.href = r.redirectTo;
    } catch (e) {
      setError(errorMessage(e, t));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-navy p-4">
      <div className="w-full max-w-md rounded-xl bg-card p-8 shadow-2xl">
        <div className="-mx-8 -mt-8 mb-6 flex items-center justify-center rounded-t-xl bg-navy px-6 py-6"><img src="/logo.png" alt="Arctic Cargo" className="h-16 w-auto" /></div>
        <h1 className="mb-4 text-center text-lg">{t("claude.consent.title")}</h1>
        {q.isLoading ? (
          <p className="text-center text-sm text-muted-foreground" role="status">{t("claude.consent.loading")}</p>
        ) : q.isError || !q.data ? (
          <div className="space-y-4 text-center">
            <p role="alert" className="text-sm text-destructive">{t("claude.consent.invalid")}</p>
            <Button asChild variant="outline"><a href="/">{t("claude.consent.back")}</a></Button>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <p>{t("claude.consent.text", { client: q.data.clientName })}</p>
            <p className="text-muted-foreground">{t("claude.consent.note")}</p>
            <div className="rounded-md border-2 border-amber-500 bg-amber-50 p-3 text-center text-amber-950" role="note">
              <p className="text-xs">{t("claude.consent.redirect", { host: "" })}</p>
              <p className="mt-1 break-all text-lg font-bold">{q.data.redirectHost}</p>
              <p className="mt-1 text-xs">{t("claude.consent.redirectWarn")}</p>
            </div>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button className="flex-1" disabled={busy} onClick={() => void decide(true)}>{t("claude.consent.allow")}</Button>
              <Button className="flex-1" variant="outline" disabled={busy} onClick={() => void decide(false)}>{t("claude.consent.deny")}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
