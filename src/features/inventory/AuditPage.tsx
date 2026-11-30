import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime, fromLocalInput } from "@/lib/format";
import type { AuditFilters } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALL, EmptyState, Field, PageHeader, QueryBoundary, SimpleSelect, TableWrap, tableCls, tdCls, thCls, trCls,
} from "./shared";

const PAGE = 50;
const ENTITIES = ["trailer", "model", "customer", "document", "maintenance", "maintenance_due", "period", "rental", "user", "role", "settings", "session"];

export default function AuditPage() {
  const { t } = useTranslation();
  const can = useCan();
  const [page, setPage] = useState(0);
  const [userId, setUserId] = useState(ALL);
  const [entity, setEntity] = useState("");
  const [action, setAction] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const filters: AuditFilters = {
    limit: PAGE, offset: page * PAGE,
    userId: userId === ALL ? undefined : userId,
    entity: entity.trim() || undefined,
    action: action.trim() || undefined,
    from: from ? fromLocalInput(`${from}T00:00`) : undefined,
    to: to ? fromLocalInput(`${to}T23:59`) : undefined,
  };
  const q = useQuery({ queryKey: ["audit", filters], queryFn: () => api.audit.list(filters), placeholderData: (p) => p });
  const users = useQuery({ queryKey: ["users"], queryFn: api.users.list, enabled: can("users", "view") });

  const reset = () => { setUserId(ALL); setEntity(""); setAction(""); setFrom(""); setTo(""); setPage(0); };
  const upd = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };

  return (
    <>
      <PageHeader title={t("pages.adminAudit")} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        {users.data && (
          <Field label={t("inv.audit.user")}>
            <SimpleSelect
              value={userId} onChange={upd(setUserId)}
              options={[{ value: ALL, label: t("inv.audit.allUsers") }, ...users.data.map((u) => ({ value: u.id, label: u.name }))]}
            />
          </Field>
        )}
        <Field label={t("inv.audit.entity")} htmlFor="ae">
          <Input id="ae" list="audit-entities" value={entity} placeholder={t("inv.audit.entityPh")} onChange={(e) => upd(setEntity)(e.target.value)} />
          <datalist id="audit-entities">{ENTITIES.map((e) => <option key={e} value={e} />)}</datalist>
        </Field>
        <Field label={t("inv.audit.action")} htmlFor="aa">
          <Input id="aa" value={action} placeholder={t("inv.audit.actionPh")} onChange={(e) => upd(setAction)(e.target.value)} />
        </Field>
        <Field label={t("inv.common.from")} htmlFor="af"><Input id="af" type="date" value={from} onChange={(e) => upd(setFrom)(e.target.value)} /></Field>
        <Field label={t("inv.common.to")} htmlFor="at"><Input id="at" type="date" value={to} onChange={(e) => upd(setTo)(e.target.value)} /></Field>
        <div className="flex items-end"><Button variant="outline" onClick={reset}>{t("inv.common.reset")}</Button></div>
      </div>

      <QueryBoundary query={q} rows={8}>
        {({ items, total }) => {
          const pages = Math.max(1, Math.ceil(total / PAGE));
          return items.length === 0 ? <EmptyState /> : (
            <>
              <TableWrap>
                <table className={tableCls}>
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className={thCls}>{t("inv.audit.at")}</th>
                      <th className={thCls}>{t("inv.audit.user")}</th>
                      <th className={thCls}>{t("inv.audit.action")}</th>
                      <th className={thCls}>{t("inv.audit.entity")}</th>
                      <th className={thCls}>{t("inv.audit.detail")}</th>
                      <th className={`${thCls} hidden lg:table-cell`}>{t("inv.audit.ip")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((a) => (
                      <tr key={a.id} className={`${trCls} align-top`}>
                        <td className={`${tdCls} whitespace-nowrap`}>{formatDateTime(a.at)}</td>
                        <td className={tdCls}>{a.userEmail ?? t("inv.audit.system")}</td>
                        <td className={tdCls}>{a.action}</td>
                        <td className={tdCls}>
                          {a.entity}
                          {a.entityId && <div className="max-w-40 truncate font-mono text-xs text-muted-foreground" title={a.entityId}>{a.entityId}</div>}
                        </td>
                        <td className={tdCls}>
                          {a.detail != null && a.detail !== "" && (
                            <details>
                              <summary className="cursor-pointer text-xs text-primary">{t("inv.audit.showDetail")}</summary>
                              <pre className="mt-1 max-w-md overflow-x-auto rounded bg-muted p-2 text-xs">{JSON.stringify(a.detail, null, 2)}</pre>
                            </details>
                          )}
                        </td>
                        <td className={`${tdCls} hidden font-mono text-xs lg:table-cell`}>{a.ip ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">{t("inv.common.total", { count: total })} · {t("inv.common.page", { page: page + 1, pages })}</span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>{t("inv.common.prev")}</Button>
                  <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>{t("inv.common.next")}</Button>
                </div>
              </div>
            </>
          );
        }}
      </QueryBoundary>
    </>
  );
}
