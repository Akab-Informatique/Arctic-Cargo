import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Plus } from "lucide-react";
import { MODULES } from "@shared/permissions";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate, formatDateTime } from "@/lib/format";
import type { ApiKeyRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  ConfirmDialog, EmptyState, Field, FormDialog, Pill, QueryBoundary, SimpleSelect, TableWrap, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";
import "./i18n.api";

const SCOPE_MODULES = MODULES.filter((m) => m !== "api");
const TONE = { active: "ok", revoked: "muted", expired: "warning" } as const;

function SecretDialog({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(secret ?? ""); setCopied(true); } catch { /* clipboard unavailable: the key stays selectable */ }
  };
  return (
    <Dialog open={secret !== null} onOpenChange={() => { /* closed only with the button, so the secret is not lost by accident */ }}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("apiAdmin.keys.secretTitle")}</DialogTitle>
          <DialogDescription>{t("apiAdmin.keys.secretWarn")}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 select-all break-all rounded-md border bg-muted px-3 py-2 text-xs">{secret}</code>
          <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t("apiAdmin.keys.copied") : t("apiAdmin.keys.copy")}
          </Button>
        </div>
        <DialogFooter><Button onClick={() => { setCopied(false); onClose(); }}>{t("apiAdmin.keys.done")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (secret: string) => void }) {
  const { t } = useTranslation();
  const users = useQuery({ queryKey: ["users"], queryFn: api.users.list, enabled: open });
  const [name, setName] = useState("");
  const [userId, setUserId] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [expiry, setExpiry] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutate(
    () => api.apiKeys.create({ name: name.trim(), userId, scopes, expiresAt: expiry ? new Date(`${expiry}T23:59:59`).toISOString() : null }),
    {
      invalidate: [["api-keys"]],
      onSuccess: (r) => { onOpenChange(false); setName(""); setUserId(""); setScopes([]); setExpiry(""); onCreated(r.secret); },
    },
  );
  const toggle = (k: string) => setScopes((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const submit = () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = t("apiAdmin.keys.nameRequired");
    if (!userId) e.userId = t("apiAdmin.keys.ownerRequired");
    if (expiry && new Date(`${expiry}T23:59:59`).getTime() <= Date.now()) e.expiry = t("apiAdmin.keys.expiryInvalid");
    setErrors(e);
    if (Object.keys(e).length === 0) create.mutate();
  };
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t("apiAdmin.keys.createTitle")} description={t("apiAdmin.keys.createDesc")} onSubmit={submit} pending={create.isPending} wide>
      <Field label={t("apiAdmin.keys.name")} error={errors.name} htmlFor="key-name">
        <Input id="key-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t("apiAdmin.keys.owner")} hint={t("apiAdmin.keys.ownerHelp")} error={errors.userId} htmlFor="key-owner">
        <SimpleSelect id="key-owner" value={userId} onChange={setUserId} placeholder={t("apiAdmin.keys.chooseOwner")}
          options={(users.data ?? []).filter((u) => u.active).map((u) => ({ value: u.id, label: `${u.name} (${u.email})` }))} />
      </Field>
      <Field label={t("apiAdmin.keys.scopes")} hint={t("apiAdmin.keys.scopesHelp")}>
        <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-1.5 rounded-md border p-3 text-sm">
          <span />
          <span className="text-xs text-muted-foreground">{t("apiAdmin.keys.view")}</span>
          <span className="text-xs text-muted-foreground">{t("apiAdmin.keys.edit")}</span>
          {SCOPE_MODULES.map((m) => (
            <div key={m} className="contents">
              <span>{t(`inv.roles.modules.${m}`, m)}</span>
              {(["view", "edit"] as const).map((a) => (
                <Checkbox key={a} checked={scopes.includes(`${m}.${a}`)} onCheckedChange={() => toggle(`${m}.${a}`)} aria-label={`${m} ${a}`} />
              ))}
            </div>
          ))}
        </div>
      </Field>
      <Field label={t("apiAdmin.keys.expires")} hint={t("apiAdmin.keys.expiryHelp")} error={errors.expiry} htmlFor="key-exp">
        <Input id="key-exp" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="max-w-48" />
      </Field>
    </FormDialog>
  );
}

export function ApiKeysTab() {
  const { t } = useTranslation();
  const canEdit = useCan()("api", "edit");
  const q = useQuery({ queryKey: ["api-keys"], queryFn: api.apiKeys.list });
  const create = useDisclosure();
  const revoke = useDisclosure<ApiKeyRow>();
  const [secret, setSecret] = useState<string | null>(null);
  const doRevoke = useMutate((id: string) => api.apiKeys.revoke(id), { invalidate: [["api-keys"]], success: t("apiAdmin.keys.revoked"), onSuccess: () => revoke.hide() });

  return (
    <div className="space-y-4">
      {canEdit && <div><Button onClick={() => create.show()}><Plus className="size-4" />{t("apiAdmin.keys.new")}</Button></div>}
      <QueryBoundary query={q}>
        {(keys) => keys.length === 0 ? <EmptyState text={t("apiAdmin.keys.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead><tr>{["name", "owner", "scopes", "created", "lastUsed", "expires", "status"].map((k) => <th key={k} className={thCls}>{t(`apiAdmin.keys.${k}`)}</th>)}<th className={thCls} /></tr></thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id} className={trCls}>
                    <td className={tdCls}><div className="font-medium">{k.name}</div><div className="font-mono text-xs text-muted-foreground">ac_live_…{k.last4}</div></td>
                    <td className={tdCls}>{k.ownerName ?? "—"}</td>
                    <td className={tdCls}>{k.scopes.length ? <span title={k.scopes.join(", ")}>{k.scopes.length}</span> : <span className="text-xs text-muted-foreground">{t("apiAdmin.keys.allScopes")}</span>}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDate(k.createdAt)}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{k.lastUsedAt ? formatDateTime(k.lastUsedAt) : t("apiAdmin.keys.never")}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{k.expiresAt ? formatDate(k.expiresAt) : t("apiAdmin.keys.never")}</td>
                    <td className={tdCls}><Pill tone={TONE[k.status]}>{t(`apiAdmin.keys.state.${k.status}`)}</Pill></td>
                    <td className={tdCls + " text-right"}>
                      {canEdit && k.status === "active" && <Button size="sm" variant="outline" onClick={() => revoke.show(k)}>{t("apiAdmin.keys.revoke")}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
      <CreateDialog open={create.open} onOpenChange={(o) => !o && create.hide()} onCreated={setSecret} />
      <SecretDialog secret={secret} onClose={() => setSecret(null)} />
      <ConfirmDialog
        open={revoke.open} onOpenChange={(o) => !o && revoke.hide()} title={t("apiAdmin.keys.revokeTitle", { name: revoke.value?.name })}
        description={t("apiAdmin.keys.revokeText")} confirmLabel={t("apiAdmin.keys.revoke")} pending={doRevoke.isPending}
        onConfirm={() => revoke.value && doRevoke.mutate(revoke.value.id)}
      />
    </div>
  );
}
