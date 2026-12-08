import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { ACTIONS, FLAGS, MODULES } from "@shared/permissions";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  ConfirmDialog, EmptyState, Field, FormDialog, PageHeader, Panel, Pill, QueryBoundary, TableWrap,
  tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";
import { PricingSettings } from "./PricingSettings";
import { CompanySettings } from "./CompanySettings";

function TurnaroundCard() {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("settings", "edit");
  const q = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  return (
    <Panel title={t("inv.settings.general")}>
      <QueryBoundary query={q} rows={1}>{(s) => <TurnaroundForm settings={s} canEdit={canEdit} />}</QueryBoundary>
    </Panel>
  );
}

function TurnaroundForm({ settings, canEdit }: { settings: Record<string, string>; canEdit: boolean }) {
  const { t } = useTranslation();
  const [v, setV] = useState(settings.turnaround_hours ?? "24");
  const [err, setErr] = useState<string | null>(null);
  const save = useMutate(
    () => api.settings.update({ ...settings, turnaround_hours: v.trim() }),
    { invalidate: [["settings"]], success: t("common.saved") },
  );
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d+$/.test(v.trim()) || Number(v) > 720) return setErr(t("inv.settings.turnaroundInvalid"));
        setErr(null);
        save.mutate();
      }}
    >
      <Field label={t("inv.settings.turnaround")} hint={t("inv.settings.turnaroundHelp")} error={err} htmlFor="ta" className="w-full max-w-md">
        <Input id="ta" inputMode="numeric" value={v} disabled={!canEdit} onChange={(e) => setV(e.target.value)} className="max-w-32" />
      </Field>
      {canEdit && <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>}
    </form>
  );
}

function RoleEditor({ role, canEdit, onDeleted }: { role: Role; canEdit: boolean; onDeleted: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [perms, setPerms] = useState<Set<string>>(new Set(role.permissions));
  const [requireTotp, setRequireTotp] = useState(role.requireTotp);
  const [err, setErr] = useState<string | null>(null);
  const del = useDisclosure();

  const system = !!role.system;
  const save = useMutate(
    () => api.roles.update(role.id, { name: name.trim(), description, permissions: [...perms], requireTotp }),
    { invalidate: [["roles"], ["users"]], success: t("inv.roles.saved") },
  );
  const remove = useMutate(() => api.roles.remove(role.id), {
    invalidate: [["roles"]], success: t("common.deleted"), onSuccess: () => { del.hide(); onDeleted(); },
  });
  const toggle = (p: string, on: boolean) => setPerms((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });
  // A system role can only gain permissions.
  const locked = (p: string) => !canEdit || (system && role.permissions.includes(p));

  const box = (p: string, label: string) => (
    <Checkbox checked={perms.has(p)} disabled={locked(p)} aria-label={label} onCheckedChange={(v) => toggle(p, v === true)} />
  );

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setErr(t("inv.common.required"));
        setErr(null);
        save.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("inv.roles.name")} htmlFor="rn" error={err}>
          <Input id="rn" value={name} disabled={!canEdit || system} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
        <Field label={t("inv.roles.description")} htmlFor="rd">
          <Input id="rd" value={description} disabled={!canEdit} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </Field>
      </div>
      {system && <p className="text-xs text-muted-foreground">{t("inv.roles.systemHelp")}</p>}

      <TableWrap>
        <table className={tableCls}>
          <thead className="bg-secondary/50">
            <tr>
              <th className={thCls}>{t("inv.roles.module")}</th>
              {ACTIONS.map((a) => <th key={a} className={cn(thCls, "text-center")}>{t(`inv.roles.${a}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <tr key={m} className={trCls}>
                <td className={tdCls}>{t(`inv.roles.modules.${m}`)}</td>
                {ACTIONS.map((a) => <td key={a} className={cn(tdCls, "text-center")}>{box(`${m}.${a}`, `${t(`inv.roles.modules.${m}`)} ${t(`inv.roles.${a}`)}`)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>

      <div className="space-y-3">
        <h3 className="text-xs">{t("inv.roles.flags")}</h3>
        {FLAGS.map((fl) => (
          <div key={fl} className="flex items-center gap-2">
            {box(fl, t(`inv.roles.flagNames.${fl}`))}
            <Label>{t(`inv.roles.flagNames.${fl}`)}</Label>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1">
          <Switch id="rt" checked={requireTotp} disabled={!canEdit} onCheckedChange={setRequireTotp} />
          <Label htmlFor="rt">{t("inv.roles.requireTotp")}</Label>
        </div>
      </div>

      {canEdit && (
        <div className="flex justify-between gap-2">
          <div>
            {!system && can("users", "delete") && (
              <Button type="button" variant="destructive" onClick={() => del.show()}><Trash2 />{t("common.delete")}</Button>
            )}
          </div>
          <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
        </div>
      )}
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.roles.deleteTitle")}
        description={t("inv.roles.deleteText", { name: role.name })} pending={remove.isPending} onConfirm={() => remove.mutate()}
      />
    </form>
  );
}

function NewRoleDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: Role) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useMutate(
    () => api.roles.create({ name: name.trim(), description: "", permissions: ["dashboard.view"], requireTotp: false }),
    { invalidate: [["roles"]], success: t("inv.roles.saved"), onSuccess: (r) => { onClose(); onCreated(r); } },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={t("inv.roles.new")} pending={m.isPending}
      onSubmit={() => { if (!name.trim()) return setErr(t("inv.common.required")); setErr(null); m.mutate(); }}
    >
      <Field label={t("inv.roles.name")} htmlFor="nrn" error={err}><Input id="nrn" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus /></Field>
    </FormDialog>
  );
}

function RolesCard() {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("users", "edit");
  const q = useQuery({ queryKey: ["roles"], queryFn: api.roles.list });
  const [selected, setSelected] = useState<string | null>(null);
  const add = useDisclosure();
  return (
    <Panel
      title={t("inv.roles.title")}
      actions={canEdit && <Button size="sm" onClick={() => add.show()}><Plus />{t("inv.roles.new")}</Button>}
    >
      <QueryBoundary query={q}>
        {(roles) => {
          const current = roles.find((r) => r.id === selected) ?? roles[0];
          if (!current) return <EmptyState />;
          return (
            <div className="grid gap-5 lg:grid-cols-[16rem_1fr]">
              <ul className="space-y-1" aria-label={t("inv.roles.title")}>
                {roles.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button" onClick={() => setSelected(r.id)}
                      className={cn("w-full rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent", r.id === current.id && "border-primary bg-accent")}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{r.name}</span>
                        {r.system && <Pill tone="muted">{t("inv.roles.system")}</Pill>}
                      </div>
                      <div className="text-xs text-muted-foreground">{t("inv.roles.users", { count: r.userCount ?? 0 })}</div>
                    </button>
                  </li>
                ))}
              </ul>
              <RoleEditor key={current.id} role={current} canEdit={canEdit} onDeleted={() => setSelected(null)} />
            </div>
          );
        }}
      </QueryBoundary>
      {add.open && <NewRoleDialog onClose={add.hide} onCreated={(r) => setSelected(r.id)} />}
    </Panel>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <>
      <PageHeader title={t("pages.adminSettings")} />
      <div className="space-y-5">
        <CompanySettings />
        <TurnaroundCard />
        <PricingSettings />
        {can("users", "view") && <RolesCard />}
      </div>
    </>
  );
}
