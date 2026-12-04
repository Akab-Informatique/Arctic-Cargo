import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { TurnstileIntegration } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, Panel, Pill, useMutate } from "./shared";
import { SecretField } from "./IntegrationsTab";
import "./i18n.api";
import "./i18n.turnstile";

export function TurnstileForm({ data, canEdit }: { data: TurnstileIntegration; canEdit: boolean }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(data.enabled);
  const [siteKey, setSiteKey] = useState(data.config.siteKey ?? "");
  const [secretKey, setSecretKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutate(
    () => api.integrations.saveTurnstile({ enabled, config: { siteKey: siteKey.trim() }, secrets: { secretKey: secretKey.trim() || undefined } }),
    { invalidate: [["integrations"]], success: t("apiAdmin.int.saved"), onSuccess: () => setSecretKey("") },
  );
  const test = useMutate(() => api.integrations.testTurnstile(), {
    invalidate: [["integrations"]],
    onSuccess: (r) => (r.ok ? toast.success(t("turnstile.testOk")) : toast.error(t("apiAdmin.int.testFail", { error: r.error }))),
  });
  const state = !data.enabled ? "off" : data.lastTestOk === true ? "ok" : data.lastTestOk === false ? "failed" : "untested";
  const submit = () => {
    const e: Record<string, string> = {};
    if (enabled && !siteKey.trim()) e.siteKey = t("turnstile.invalidSiteKey");
    if (enabled && ((!data.secrets.secretKey && !secretKey.trim()) || !siteKey.trim())) e.enabled = t("apiAdmin.int.incomplete");
    setErrors(e);
    if (Object.keys(e).length === 0) save.mutate();
  };
  return (
    <Panel
      title={t("turnstile.title")}
      actions={<Pill tone={{ ok: "ok", failed: "danger", untested: "info", off: "muted" }[state] as "ok"}>{t(`apiAdmin.int.s.${state}`)}</Pill>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-sm text-muted-foreground">{t("turnstile.desc")}</p>
        <Field label={t("apiAdmin.int.enabled")} error={errors.enabled}>
          <Switch checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} aria-label={t("apiAdmin.int.enabled")} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("turnstile.siteKey")} htmlFor="ts-site" error={errors.siteKey}>
            <Input id="ts-site" value={siteKey} disabled={!canEdit} onChange={(e) => setSiteKey(e.target.value)} autoComplete="off" />
          </Field>
          <SecretField id="ts-sk" label={t("turnstile.secretKey")} masked={data.secrets.secretKey} value={secretKey} onChange={setSecretKey} disabled={!canEdit} />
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
