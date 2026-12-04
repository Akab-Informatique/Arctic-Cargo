import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { StripeIntegration } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field, Panel, Pill, useMutate } from "./shared";
import { SecretField } from "./IntegrationsTab";
import "./i18n.api";
import "./i18n.stripe";

const KEY = /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/;
const PK = /^pk_(test|live)_[A-Za-z0-9]+$/;
const WH = /^whsec_[A-Za-z0-9]+$/;

export function StripeForm({ data, canEdit }: { data: StripeIntegration; canEdit: boolean }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(data.enabled);
  const [secretKey, setSecretKey] = useState("");
  const [publishableKey, setPublishableKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutate(
    () => api.integrations.saveStripe({ enabled, secrets: { secretKey: secretKey.trim() || undefined, publishableKey: publishableKey.trim() || undefined, webhookSecret: webhookSecret.trim() || undefined } }),
    { invalidate: [["integrations"], ["stripe-status"]], success: t("apiAdmin.int.saved"), onSuccess: () => { setSecretKey(""); setPublishableKey(""); setWebhookSecret(""); } },
  );
  const test = useMutate(() => api.integrations.testStripe(), {
    invalidate: [["integrations"]],
    onSuccess: (r) => (r.ok ? toast.success(t("stripe.testOk", { mode: r.mode })) : toast.error(t("apiAdmin.int.testFail", { error: r.error }))),
  });
  const state = !data.enabled ? "off" : data.lastTestOk === true ? "ok" : data.lastTestOk === false ? "failed" : "untested";
  const mode = data.config.mode === "live" || data.config.mode === "test" ? data.config.mode : null;
  const submit = () => {
    const e: Record<string, string> = {};
    if (secretKey.trim() && !KEY.test(secretKey.trim())) e.secretKey = t("stripe.invalidKey");
    if (publishableKey.trim() && !PK.test(publishableKey.trim())) e.publishableKey = t("stripe.invalidKey");
    if (webhookSecret.trim() && !WH.test(webhookSecret.trim())) e.webhookSecret = t("stripe.invalidKey");
    if (enabled && ((!data.secrets.secretKey && !secretKey.trim()) || (!data.secrets.webhookSecret && !webhookSecret.trim()))) e.enabled = t("apiAdmin.int.incomplete");
    setErrors(e);
    if (Object.keys(e).length === 0) save.mutate();
  };
  const fieldError = (k: string) => (errors[k] ? <p role="alert" className="mt-1 text-sm text-destructive">{errors[k]}</p> : null);
  return (
    <Panel
      title={t("stripe.title")}
      actions={<Pill tone={{ ok: "ok", failed: "danger", untested: "info", off: "muted" }[state] as "ok"}>{t(`apiAdmin.int.s.${state}`)}</Pill>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-sm text-muted-foreground">{t("stripe.desc")}</p>
        <div role="status" className={`rounded-md border px-3 py-2 text-sm font-semibold ${mode === "live" ? "border-destructive/50 bg-destructive/10 text-destructive" : "bg-muted"}`}>
          {mode ? t(`stripe.mode.${mode}`) : t("stripe.modeUnknown")}
        </div>
        <Field label={t("apiAdmin.int.enabled")} error={errors.enabled}>
          <Switch checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} aria-label={t("apiAdmin.int.enabled")} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <SecretField id="st-sk" label={t("stripe.secretKey")} masked={data.secrets.secretKey} value={secretKey} onChange={setSecretKey} disabled={!canEdit} />
            {fieldError("secretKey")}
          </div>
          <div>
            <SecretField id="st-pk" label={t("stripe.publishableKey")} masked={data.secrets.publishableKey} value={publishableKey} onChange={setPublishableKey} disabled={!canEdit} />
            {fieldError("publishableKey")}
          </div>
          <div>
            <SecretField id="st-wh" label={t("stripe.webhookSecret")} masked={data.secrets.webhookSecret} value={webhookSecret} onChange={setWebhookSecret} disabled={!canEdit} />
            {fieldError("webhookSecret")}
          </div>
        </div>
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">{t("stripe.webhookUrl")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded-md border bg-muted px-3 py-2">{data.webhookUrl}</code>
            <Button type="button" variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(data.webhookUrl).then(() => toast.success(t("stripe.links.copied")))}>{t("stripe.copy")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("stripe.events")}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("apiAdmin.int.lastTest")} : {data.lastTestAt ? formatDateTime(data.lastTestAt) : t("apiAdmin.int.noTest")}
          {data.lastTestOk === false && data.lastError ? ` — ${data.lastError}` : ""}
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
            <Button type="button" variant="outline" disabled={test.isPending || !data.secrets.secretKey} onClick={() => test.mutate()}>
              {test.isPending ? t("apiAdmin.int.testing") : t("apiAdmin.int.test")}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}
