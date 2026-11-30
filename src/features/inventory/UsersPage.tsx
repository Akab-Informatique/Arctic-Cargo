import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Copy, KeyRound, MoreHorizontal, Pencil, Plus, ShieldCheck, ShieldOff, UserCheck, UserX } from "lucide-react";
import { toast } from "sonner";
import { ACTIONS, FLAGS, MODULES, type PermissionKey } from "@shared/permissions";
import { api } from "@/lib/api";
import { useAuth, useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { PermissionOverride, Role, UserRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  ConfirmDialog, EmptyState, Field, FormDialog, PageHeader, Pill, QueryBoundary, SimpleSelect, TableWrap,
  tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";

function TempPasswordDialog({ password, name, onClose }: { password: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(password);
      toast.success(t("inv.common.copied"));
    } catch { /* clipboard unavailable */ }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("inv.users.tempPasswordTitle")}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">{t("inv.users.tempPasswordHelp")}</p>
        <div className="flex items-center gap-2">
          <code className="flex-1 select-all rounded-md border bg-muted px-3 py-2 font-mono text-base tracking-wide">{password}</code>
          <Button variant="outline" size="icon" onClick={() => void copy()} aria-label={t("inv.common.copy")}><Copy /></Button>
        </div>
        <DialogFooter><Button onClick={onClose}>{t("inv.users.done")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserDialog({ user, roles, onClose, onCreated }: { user: UserRow | null; roles: Role[]; onClose: () => void; onCreated: (u: UserRow, pw: string) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [roleId, setRoleId] = useState(user?.roleId ?? roles[0]?.id ?? "");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutate(
    async () => {
      if (user) { await api.users.update(user.id, { name: name.trim(), email: email.trim(), roleId }); return null; }
      return api.users.create({ name: name.trim(), email: email.trim(), roleId });
    },
    {
      invalidate: [["users"], ["roles"]],
      onSuccess: (r) => {
        onClose();
        if (r) { toast.success(t("inv.users.created")); onCreated(r.user, r.temporaryPassword); } else toast.success(t("inv.users.changed"));
      },
    },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={user ? t("inv.users.edit") : t("inv.users.create")} pending={m.isPending}
      onSubmit={() => {
        const e: Record<string, string> = {};
        if (!name.trim()) e.name = t("inv.common.required");
        if (!/^\S+@\S+\.\S+$/.test(email.trim())) e.email = t("inv.users.emailInvalid");
        if (!roleId) e.role = t("inv.common.required");
        setErrs(e);
        if (!Object.keys(e).length) m.mutate();
      }}
    >
      <Field label={t("inv.users.name")} htmlFor="un" error={errs.name}><Input id="un" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label={t("inv.users.email")} htmlFor="ue" error={errs.email}><Input id="ue" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label={t("inv.users.role")} error={errs.role}>
        <SimpleSelect value={roleId} onChange={setRoleId} options={roles.map((r) => ({ value: r.id, label: r.name }))} />
      </Field>
    </FormDialog>
  );
}

type Choice = "inherit" | "grant" | "deny";

function OverridesDialog({ user, role, onClose }: { user: UserRow; role?: Role; onClose: () => void }) {
  const { t } = useTranslation();
  const [map, setMap] = useState<Record<string, Choice>>(() => Object.fromEntries((user.overrides ?? []).map((o) => [o.permission, o.effect])));
  const m = useMutate(
    () => {
      const list: PermissionOverride[] = Object.entries(map).filter(([, v]) => v !== "inherit").map(([permission, effect]) => ({ permission: permission as PermissionKey, effect: effect as "grant" | "deny" }));
      return api.users.setOverrides(user.id, list);
    },
    { invalidate: [["users"]], success: t("common.saved"), onSuccess: onClose },
  );
  const rolePerms = new Set(role?.permissions ?? []);
  const cell = (perm: string) => (
    <SimpleSelect
      className="h-8 min-w-32 text-xs" value={map[perm] ?? "inherit"} onChange={(v) => setMap((s) => ({ ...s, [perm]: v as Choice }))}
      options={[
        { value: "inherit", label: `${t("inv.users.inherit")} ${rolePerms.has(perm) ? "✓" : "✗"}` },
        { value: "grant", label: t("inv.users.grant") },
        { value: "deny", label: t("inv.users.deny") },
      ]}
    />
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={`${t("inv.users.overrides")} · ${user.name}`} description={t("inv.users.overridesHelp")}
      pending={m.isPending} onSubmit={() => m.mutate()} wide
    >
      <TableWrap>
        <table className={tableCls}>
          <thead className="bg-secondary/50">
            <tr>
              <th className={thCls}>{t("inv.roles.module")}</th>
              {ACTIONS.map((a) => <th key={a} className={thCls}>{t(`inv.roles.${a}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((mod) => (
              <tr key={mod} className={trCls}>
                <td className={tdCls}>{t(`inv.roles.modules.${mod}`)}</td>
                {ACTIONS.map((a) => <td key={a} className={tdCls}>{cell(`${mod}.${a}`)}</td>)}
              </tr>
            ))}
            {FLAGS.map((fl) => (
              <tr key={fl} className={trCls}>
                <td className={tdCls} colSpan={2}>{t(`inv.roles.flagNames.${fl}`)}</td>
                <td className={tdCls} colSpan={2}>{cell(fl)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </FormDialog>
  );
}

export default function UsersPage() {
  const { t } = useTranslation();
  const can = useCan();
  const { user: me } = useAuth();
  const canEdit = can("users", "edit");
  const users = useQuery({ queryKey: ["users"], queryFn: api.users.list });
  const roles = useQuery({ queryKey: ["roles"], queryFn: api.roles.list });

  const edit = useDisclosure<UserRow | "new">();
  const overrides = useDisclosure<UserRow>();
  const confirm = useDisclosure<{ kind: "deactivate" | "resetPassword" | "resetTotp"; user: UserRow }>();
  const temp = useDisclosure<{ password: string; name: string }>();

  const inv = [["users"]];
  const act = useMutate(
    async (a: { kind: "deactivate" | "reactivate" | "resetPassword" | "resetTotp"; user: UserRow }) => {
      if (a.kind === "deactivate") return api.users.deactivate(a.user.id);
      if (a.kind === "reactivate") return api.users.reactivate(a.user.id);
      if (a.kind === "resetTotp") return api.users.resetTotp(a.user.id);
      return api.users.resetPassword(a.user.id);
    },
    {
      invalidate: inv,
      onSuccess: (r, a) => {
        confirm.hide();
        if (a.kind === "resetPassword") temp.show({ password: (r as { temporaryPassword: string }).temporaryPassword, name: a.user.name });
        else toast.success(t("inv.users.changed"));
      },
    },
  );

  return (
    <>
      <PageHeader
        title={t("pages.adminUsers")}
        actions={canEdit && <Button onClick={() => edit.show("new")} disabled={!roles.data}><Plus />{t("inv.users.create")}</Button>}
      />
      <QueryBoundary query={users} rows={6}>
        {(rows) => rows.length === 0 ? <EmptyState /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.users.name")}</th>
                  <th className={thCls}>{t("inv.users.email")}</th>
                  <th className={thCls}>{t("inv.users.role")}</th>
                  <th className={thCls}>{t("inv.users.status")}</th>
                  <th className={`${thCls} hidden md:table-cell`}>{t("inv.users.twoFactor")}</th>
                  <th className={`${thCls} hidden lg:table-cell`}>{t("inv.users.lastLogin")}</th>
                  <th className={thCls} />
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const active = u.active !== false;
                  const self = u.id === me?.id;
                  return (
                    <tr key={u.id} className={`${trCls} ${active ? "" : "opacity-60"}`}>
                      <td className={`${tdCls} font-medium`}>{u.name}{self && <span className="ml-2 text-xs text-muted-foreground">({t("inv.users.you")})</span>}</td>
                      <td className={tdCls}>{u.email}</td>
                      <td className={tdCls}>{u.roleName ?? roles.data?.find((r) => r.id === u.roleId)?.name ?? t("inv.common.dash")}</td>
                      <td className={tdCls}><Pill tone={active ? "ok" : "muted"}>{active ? t("inv.users.active") : t("inv.users.inactive")}</Pill></td>
                      <td className={`${tdCls} hidden md:table-cell`}>{u.totpEnabled ? <ShieldCheck className="size-4 text-success" aria-label={t("common.yes")} /> : <ShieldOff className="size-4 text-muted-foreground" aria-label={t("common.no")} />}</td>
                      <td className={`${tdCls} hidden whitespace-nowrap lg:table-cell`}>{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : t("inv.users.never")}</td>
                      <td className={`${tdCls} text-right`}>
                        {canEdit && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={t("common.actions")}><MoreHorizontal /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => edit.show(u)}><Pencil />{t("common.edit")}</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => overrides.show(u)}><ShieldCheck />{t("inv.users.overrides")}</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => confirm.show({ kind: "resetPassword", user: u })}><KeyRound />{t("inv.users.resetPassword")}</DropdownMenuItem>
                              {u.totpEnabled && <DropdownMenuItem onSelect={() => confirm.show({ kind: "resetTotp", user: u })}><ShieldOff />{t("inv.users.resetTotp")}</DropdownMenuItem>}
                              <DropdownMenuSeparator />
                              {active
                                ? <DropdownMenuItem disabled={self} onSelect={() => confirm.show({ kind: "deactivate", user: u })}><UserX />{t("inv.users.deactivate")}</DropdownMenuItem>
                                : <DropdownMenuItem onSelect={() => act.mutate({ kind: "reactivate", user: u })}><UserCheck />{t("inv.users.reactivate")}</DropdownMenuItem>}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>

      {edit.value && roles.data && (
        <UserDialog
          user={edit.value === "new" ? null : edit.value} roles={roles.data} onClose={edit.hide}
          onCreated={(u, pw) => temp.show({ password: pw, name: `${u.name} (${u.email})` })}
        />
      )}
      {overrides.value && <OverridesDialog user={overrides.value} role={roles.data?.find((r) => r.id === overrides.value!.roleId)} onClose={overrides.hide} />}
      {temp.value && <TempPasswordDialog password={temp.value.password} name={temp.value.name} onClose={temp.hide} />}
      <ConfirmDialog
        open={confirm.open} onOpenChange={(o) => !o && confirm.hide()} pending={act.isPending} destructive={confirm.value?.kind !== "resetPassword"}
        title={confirm.value ? t(`inv.users.${confirm.value.kind}Title`) : ""}
        description={confirm.value ? t(`inv.users.${confirm.value.kind}Text`, { name: confirm.value.user.name }) : ""}
        confirmLabel={confirm.value ? t(`inv.users.${confirm.value.kind}`) : undefined}
        onConfirm={() => confirm.value && act.mutate(confirm.value)}
      />
    </>
  );
}
