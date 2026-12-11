import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { Microsoft365Integration } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, Panel, Pill, useMutate } from "./shared";
import { SecretField } from "./IntegrationsTab";
import "./i18n.api";
import "./i18n.microsoft365";

export function Microsoft365Form({ data, canEdit }: { data: Microsoft365Integration; canEdit: boolean }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(data.enabled);
  const [tenantId, setTenantId] = useState(data.config.tenantId ?? "");
  const [clientId, setClientId] = useState(data.config.clientId ?? "");
  const [mailbox, setMailbox] = useState(data.config.mailbox ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutate(
    () => api.integrations.saveMicrosoft365({ enabled, config: { tenantId: tenantId.trim(), clientId: clientId.trim(), mailbox: mailbox.trim() }, secrets: { clientSecret: clientSecret.trim() || undefined } }),
    { invalidate: [["integrations"]], success: t("apiAdmin.int.saved"), onSuccess: () => setClientSecret("") },
  );
  const test = useMutate(() => api.integrations.testMicrosoft365(), {
    invalidate: [["integrations"]],
    onSuccess: (r) => (r.ok ? toast.success(t("m365.testOk")) : toast.error(t("apiAdmin.int.testFail", { error: r.error }))),
  });
  const state = !data.enabled ? "off" : data.lastTestOk === true ? "ok" : data.lastTestOk === false ? "failed" : "untested";
  const submit = () => {
    const e: Record<string, string> = {};
    if (mailbox.trim() && !/^\S+@\S+\.\S+$/.test(mailbox.trim())) e.mailbox = t("m365.mailboxInvalid");
    if (enabled && (!tenantId.trim() || !clientId.trim())) e.tenantId = t("m365.invalid");
    if (enabled && !data.secrets.clientSecret && !clientSecret.trim()) e.enabled = t("apiAdmin.int.incomplete");
    setErrors(e);
    if (Object.keys(e).length === 0) save.mutate();
  };
  return (
    <Panel title={t("m365.title")} actions={<Pill tone={{ ok: "ok", failed: "danger", untested: "info", off: "muted" }[state] as "ok"}>{t(`apiAdmin.int.s.${state}`)}</Pill>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="text-sm text-muted-foreground">{t("m365.desc")}</p>
        <Field label={t("apiAdmin.int.enabled")} error={errors.enabled}>
          <Switch checked={enabled} disabled={!canEdit} onCheckedChange={setEnabled} aria-label={t("apiAdmin.int.enabled")} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("m365.tenantId")} htmlFor="m365-tenant" error={errors.tenantId}><Input id="m365-tenant" value={tenantId} disabled={!canEdit} onChange={(e) => setTenantId(e.target.value)} autoComplete="off" /></Field>
          <Field label={t("m365.clientId")} htmlFor="m365-client"><Input id="m365-client" value={clientId} disabled={!canEdit} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></Field>
          <SecretField id="m365-secret" label={t("m365.clientSecret")} masked={data.secrets.clientSecret} value={clientSecret} onChange={setClientSecret} disabled={!canEdit} />
          <Field label={t("m365.mailbox")} htmlFor="m365-mailbox" hint={t("m365.mailboxHelp")} error={errors.mailbox}><Input id="m365-mailbox" type="email" value={mailbox} placeholder="info@arctic-cargo.com" disabled={!canEdit} onChange={(e) => setMailbox(e.target.value)} /></Field>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("apiAdmin.int.lastTest")} : {data.lastTestAt ? formatDateTime(data.lastTestAt) : t("apiAdmin.int.noTest")}
          {data.lastTestOk === false && data.lastError ? ` — ${data.lastError}` : ""}
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
            <Button type="button" variant="outline" disabled={test.isPending || !data.secrets.clientSecret} onClick={() => test.mutate()}>
              {test.isPending ? t("apiAdmin.int.testing") : t("m365.test")}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}
