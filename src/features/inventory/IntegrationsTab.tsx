import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { GoogleMapsIntegration, MailjetIntegration, StripeIntegration, TurnstileIntegration, Microsoft365Integration } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { StripeForm } from "./StripeIntegration";
import { TurnstileForm } from "./TurnstileIntegration";
import { Microsoft365Form } from "./Microsoft365Integration";
import { Field, Panel, Pill, QueryBoundary, useMutate } from "./shared";
import "./i18n.api";
import "@/features/pricing/i18n";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function MailStatusCard() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["mail-status"], queryFn: api.integrations.mailStatus });
  return (
    <Panel title={t("apiAdmin.int.mailStatus")}>
      <QueryBoundary query={q} rows={1}>
        {(s) => (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted-foreground">{t("apiAdmin.int.activeProvider")}</span>
            <Pill tone={s.provider === "log" ? "warning" : "ok"}>{t(`apiAdmin.int.providers.${s.provider}`)}</Pill>
            <span className="text-muted-foreground">{t(`apiAdmin.int.providerHelp.${s.provider}`)}</span>
          </div>
        )}
      </QueryBoundary>
    </Panel>
  );
}

export function SecretField({ id, label, masked, value, onChange, disabled }: {
  id: string; label: string; masked: string | null; value: string; onChange: (v: string) => void; disabled: boolean;
}) {
  const { t } = useTranslation();
  const [replacing, setReplacing] = useState(!masked);
  return (
    <Field label={label} htmlFor={id} hint={t("apiAdmin.int.secretHelp")}>
      {replacing ? (
        <div className="flex gap-2">
          <Input id={id} type="password" autoComplete="off" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
          {masked && <Button type="button" variant="outline" onClick={() => { onChange(""); setReplacing(false); }}>{t("apiAdmin.int.cancelReplace")}</Button>}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <code className="rounded-md border bg-muted px-3 py-2 text-sm">{masked}</code>
          {!disabled && <Button type="button" variant="outline" onClick={() => setReplacing(true)}>{t("apiAdmin.int.replace")}</Button>}
        </div>
      )}
    </Field>
  );
}

function MailjetForm({ data, canEdit }: { data: MailjetIntegration; canEdit: boolean }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(data.enabled);
  const [senderEmail, setSenderEmail] = useState(data.config.senderEmail ?? "");
  const [senderName, setSenderName] = useState(data.config.senderName ?? "Arctic Cargo");
  const [replyTo, setReplyTo] = useState(data.config.replyTo ?? "");
  const [apiKey, setApiKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const refresh = [["integrations"], ["mail-status"]];
  const save = useMutate(
    () => api.integrations.saveMailjet({ enabled, config: { senderEmail: senderEmail.trim(), senderName: senderName.trim(), replyTo: replyTo.trim() }, secrets: { apiKey: apiKey.trim() || undefined, secretKey: secretKey.trim() || undefined } }),
    { invalidate: refresh, success: t("apiAdmin.int.saved"), onSuccess: () => { setApiKey(""); setSecretKey(""); } },
  );
  const test = useMutate(() => api.integrations.testMailjet(), {
    invalidate: refresh,
    onSuccess: (r) => (r.ok ? toast.success(t("apiAdmin.int.testOk", { to: r.to })) : toast.error(t("apiAdmin.int.testFail", { error: r.error }))),
  });
  const state = !data.enabled ? "off" : data.lastTestOk === true ? "ok" : data.lastTestOk === false ? "failed" : "untested";
  const submit = () => {
    const e: Record<string, string> = {};
    if (senderEmail.trim() && !EMAIL.test(senderEmail.trim())) e.senderEmail = t("apiAdmin.int.emailInvalid");
    if (replyTo.trim() && !EMAIL.test(replyTo.trim())) e.replyTo = t("apiAdmin.int.emailInvalid");
    if (enabled && (!senderEmail.trim() || (!data.secrets.apiKey && !apiKey.trim()) || (!data.secrets.secretKey && !secretKey.trim()))) e.enabled = t("apiAdmin.int.incomplete");
    setErrors(e);
    if (Object.keys(e).length === 0) save.mutate();
  };
  return (
    <Panel
      title={t("apiAdmin.int.mailjet")}
      actions={<Pill tone={{ ok: "ok", failed: "danger", untested: "info", off: "muted" }[state] as "ok"}>{t(`apiAdmin.int.s.${state}`)}</Pill>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-sm text-muted-foreground">{t("apiAdmin.int.mailjetDesc")}</p>
        <Field label={t("apiAdmin.int.enabled")} error={errors.enabled}>
          <Switch checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} aria-label={t("apiAdmin.int.enabled")} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <SecretField id="mj-key" label={t("apiAdmin.int.apiKey")} masked={data.secrets.apiKey} value={apiKey} onChange={setApiKey} disabled={!canEdit} />
          <SecretField id="mj-secret" label={t("apiAdmin.int.secretKey")} masked={data.secrets.secretKey} value={secretKey} onChange={setSecretKey} disabled={!canEdit} />
          <Field label={t("apiAdmin.int.senderEmail")} htmlFor="mj-from" error={errors.senderEmail}>
            <Input id="mj-from" type="email" value={senderEmail} disabled={!canEdit} onChange={(e) => setSenderEmail(e.target.value)} />
          </Field>
          <Field label={t("apiAdmin.int.senderName")} htmlFor="mj-name">
            <Input id="mj-name" value={senderName} maxLength={100} disabled={!canEdit} onChange={(e) => setSenderName(e.target.value)} />
          </Field>
          <Field label={t("apiAdmin.int.replyTo")} htmlFor="mj-reply" error={errors.replyTo}>
            <Input id="mj-reply" type="email" value={replyTo} disabled={!canEdit} onChange={(e) => setReplyTo(e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("apiAdmin.int.lastTest")} : {data.lastTestAt ? formatDateTime(data.lastTestAt) : t("apiAdmin.int.noTest")}
          {data.lastTestOk === false && data.lastError ? ` — ${data.lastError}` : ""}
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
            <Button type="button" variant="outline" disabled={test.isPending || !data.secrets.apiKey || !data.secrets.secretKey || !data.config.senderEmail} onClick={() => test.mutate()}>
              {test.isPending ? t("apiAdmin.int.testing") : t("apiAdmin.int.test")}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}

function GoogleMapsForm({ data, canEdit }: { data: GoogleMapsIntegration; canEdit: boolean }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(data.enabled);
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutate(
    () => api.integrations.saveGoogleMaps({ enabled, secrets: { apiKey: apiKey.trim() || undefined } }),
    { invalidate: [["integrations"]], success: t("apiAdmin.int.saved"), onSuccess: () => setApiKey("") },
  );
  const test = useMutate(() => api.integrations.testGoogleMaps(), {
    invalidate: [["integrations"]],
    onSuccess: (r) => (r.ok ? toast.success(t("pricing.gmaps.testOk")) : toast.error(t("apiAdmin.int.testFail", { error: r.error }))),
  });
  const state = !data.enabled ? "off" : data.lastTestOk === true ? "ok" : data.lastTestOk === false ? "failed" : "untested";
  const submit = () => {
    if (enabled && !data.secrets.apiKey && !apiKey.trim()) return setError(t("apiAdmin.int.incomplete"));
    setError(null);
    save.mutate();
  };
  return (
    <Panel
      title={t("pricing.gmaps.title")}
      actions={<Pill tone={{ ok: "ok", failed: "danger", untested: "info", off: "muted" }[state] as "ok"}>{t(`apiAdmin.int.s.${state}`)}</Pill>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-sm text-muted-foreground">{t("pricing.gmaps.desc")}</p>
        <Field label={t("apiAdmin.int.enabled")} error={error}>
          <Switch checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} aria-label={t("apiAdmin.int.enabled")} />
        </Field>
        <div className="max-w-xl">
          <SecretField id="gm-key" label={t("apiAdmin.int.apiKey")} masked={data.secrets.apiKey} value={apiKey} onChange={setApiKey} disabled={!canEdit} />
        </div>
        <p className="text-xs text-muted-foreground">
          {t("apiAdmin.int.lastTest")} : {data.lastTestAt ? formatDateTime(data.lastTestAt) : t("apiAdmin.int.noTest")}
          {data.lastTestOk === false && data.lastError ? ` — ${data.lastError}` : ""}
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
            <Button type="button" variant="outline" disabled={test.isPending || !data.secrets.apiKey} onClick={() => test.mutate()}>
              {test.isPending ? t("apiAdmin.int.testing") : t("apiAdmin.int.test")}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}

export function IntegrationsTab() {
  const canEdit = useCan()("api", "edit");
  const q = useQuery({ queryKey: ["integrations"], queryFn: api.integrations.list });
  return (
    <div className="space-y-4">
      <MailStatusCard />
      <QueryBoundary query={q} rows={3}>
        {(list) => {
          const mj = list.find((i): i is MailjetIntegration => i.provider === "mailjet");
          // keyed on the saved state so the form re-initialises after a save
          const gm = list.find((i): i is GoogleMapsIntegration => i.provider === "google_maps");
          const st = list.find((i): i is StripeIntegration => i.provider === "stripe");
          const ts = list.find((i): i is TurnstileIntegration => i.provider === "turnstile");
          const ms = list.find((i): i is Microsoft365Integration => i.provider === "microsoft365");
          return (
            <>
              {mj ? <MailjetForm key={`${mj.enabled}|${mj.lastTestAt}|${mj.secrets.apiKey}|${mj.secrets.secretKey}|${JSON.stringify(mj.config)}`} data={mj} canEdit={canEdit} /> : null}
              {gm ? <GoogleMapsForm key={`${gm.enabled}|${gm.lastTestAt}|${gm.secrets.apiKey}`} data={gm} canEdit={canEdit} /> : null}
              {st ? <StripeForm key={`${st.enabled}|${st.lastTestAt}|${st.secrets.secretKey}|${st.secrets.webhookSecret}|${st.secrets.publishableKey}`} data={st} canEdit={canEdit} /> : null}
              {ms ? <Microsoft365Form key={`${ms.enabled}|${ms.lastTestAt}|${ms.secrets.clientSecret}|${JSON.stringify(ms.config)}`} data={ms} canEdit={canEdit} /> : null}
              {ts ? <TurnstileForm key={`${ts.enabled}|${ts.lastTestAt}|${ts.secrets.secretKey}|${ts.config.siteKey}`} data={ts} canEdit={canEdit} /> : null}
            </>
          );
        }}
      </QueryBoundary>
    </div>
  );
}
