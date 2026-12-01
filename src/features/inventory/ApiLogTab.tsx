import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ALL, EmptyState, Field, Pill, QueryBoundary, SimpleSelect, TableWrap, tableCls, tdCls, thCls, trCls } from "./shared";
import "./i18n.api";

const PAGE = 50;
const STATUSES = ["2xx", "3xx", "4xx", "5xx", "429"];

export function ApiLogTab() {
  const { t } = useTranslation();
  const [keyId, setKeyId] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [path, setPath] = useState("");
  const [page, setPage] = useState(0);
  const keys = useQuery({ queryKey: ["api-keys"], queryFn: api.apiKeys.list });
  const q = useQuery({
    queryKey: ["api-log", keyId, status, path, page],
    queryFn: () => api.apiLog({ keyId: keyId === ALL ? undefined : keyId, status: status === ALL ? undefined : status, path: path.trim() || undefined, limit: PAGE, offset: page * PAGE }),
    placeholderData: (prev) => prev,
  });
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("apiAdmin.log.key")} className="w-52">
          <SimpleSelect value={keyId} onChange={reset(setKeyId)} options={[{ value: ALL, label: t("apiAdmin.log.allKeys") }, ...(keys.data ?? []).map((k) => ({ value: k.id, label: k.name }))]} />
        </Field>
        <Field label={t("apiAdmin.log.status")} className="w-36">
          <SimpleSelect value={status} onChange={reset(setStatus)} options={[{ value: ALL, label: t("apiAdmin.log.allStatus") }, ...STATUSES.map((s) => ({ value: s, label: s }))]} />
        </Field>
        <Field label={t("apiAdmin.log.path")} className="w-56">
          <Input value={path} placeholder={t("apiAdmin.log.pathPlaceholder")} onChange={(e) => reset(setPath)(e.target.value)} />
        </Field>
      </div>
      <QueryBoundary query={q}>
        {({ items, total }) => items.length === 0 ? <EmptyState text={t("apiAdmin.log.empty")} /> : (
          <>
            <TableWrap>
              <table className={tableCls}>
                <thead><tr>{["when", "key", "method", "path", "code", "ms", "ip"].map((k) => <th key={k} className={thCls}>{t(`apiAdmin.log.${k}`)}</th>)}</tr></thead>
                <tbody>
                  {items.map((l) => (
                    <tr key={l.id} className={trCls}>
                      <td className={tdCls + " whitespace-nowrap"}>{formatDateTime(l.at)}</td>
                      <td className={tdCls}>{l.keyName ?? t("apiAdmin.log.deletedKey")}</td>
                      <td className={tdCls + " font-mono text-xs"}>{l.method}</td>
                      <td className={tdCls + " font-mono text-xs"}>{l.path}</td>
                      <td className={tdCls}><Pill tone={l.status < 300 ? "ok" : l.status < 500 ? "warning" : "danger"}>{l.status}</Pill></td>
                      <td className={tdCls + " whitespace-nowrap"}>{l.ms} ms</td>
                      <td className={tdCls + " font-mono text-xs"}>{l.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>{t("apiAdmin.log.count", { count: total })}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>{t("apiAdmin.log.prev")}</Button>
                <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>{t("apiAdmin.log.next")}</Button>
              </div>
            </div>
          </>
        )}
      </QueryBoundary>
    </div>
  );
}
