import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { api } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { TRAILER_STATUSES, type TrailerFilters, type TrailerStatus } from "@/lib/types";
import { Can } from "@/components/Can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ALL, EmptyState, PageHeader, QueryBoundary, SimpleSelect, StatusBadge, TableWrap, tableCls, tdCls, thCls, trCls,
} from "./shared";

export default function TrailersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? ALL;
  const modelId = params.get("model") ?? ALL;
  const archived = params.get("archived") ?? "active";
  const [search, setSearch] = useState(params.get("q") ?? "");

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null || v === "" || v === ALL) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };

  const filters: TrailerFilters = {
    status: status === ALL ? undefined : (status as TrailerStatus),
    modelId: modelId === ALL ? undefined : modelId,
    archived: archived === "all" ? "all" : archived === "only",
    search: params.get("q") ?? undefined,
  };
  const q = useQuery({ queryKey: ["trailers", filters], queryFn: () => api.trailers.list(filters) });
  const models = useQuery({ queryKey: ["models"], queryFn: api.models.list });

  return (
    <>
      <PageHeader
        title={t("pages.inventory")}
        actions={
          <Can module="trailers" action="edit">
            <Button asChild><Link to="/inventory/new"><Plus />{t("inv.trailers.newTitle")}</Link></Button>
          </Can>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_12rem_12rem_10rem]">
        <form className="relative" onSubmit={(e) => { e.preventDefault(); setParam("q", search.trim()); }}>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9" value={search} placeholder={t("inv.trailers.searchPh")} aria-label={t("common.search")}
            onChange={(e) => setSearch(e.target.value)} onBlur={() => setParam("q", search.trim())}
          />
        </form>
        <SimpleSelect
          value={status} onChange={(v) => setParam("status", v)}
          options={[{ value: ALL, label: t("inv.trailers.allStatuses") }, ...TRAILER_STATUSES.map((s) => ({ value: s, label: t(`inv.status.${s}`) }))]}
        />
        <SimpleSelect
          value={modelId} onChange={(v) => setParam("model", v)}
          options={[{ value: ALL, label: t("inv.trailers.allModels") }, ...(models.data ?? []).map((m) => ({ value: m.id, label: m.name }))]}
        />
        <SimpleSelect
          value={archived} onChange={(v) => setParam("archived", v === "active" ? null : v)}
          options={[
            { value: "active", label: t("inv.trailers.archivedActive") },
            { value: "only", label: t("inv.trailers.archivedOnly") },
            { value: "all", label: t("inv.trailers.archivedAll") },
          ]}
        />
      </div>

      <QueryBoundary query={q} rows={6}>
        {(rows) => rows.length === 0 ? <EmptyState /> : (
          <>
            <p className="mb-2 text-xs text-muted-foreground">{t("inv.common.total", { count: rows.length })}</p>
            <TableWrap>
              <table className={tableCls}>
                <thead className="bg-secondary/50">
                  <tr>
                    <th className={thCls}>{t("inv.trailers.unitNumber")}</th>
                    <th className={thCls}>{t("inv.trailers.model")}</th>
                    <th className={thCls}>{t("inv.trailers.plate")}</th>
                    <th className={thCls}>{t("inv.trailers.status")}</th>
                    <th className={`${thCls} hidden md:table-cell`}>{t("inv.trailers.location")}</th>
                    <th className={`${thCls} text-right`}>{t("inv.trailers.reeferHours")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={`${trCls} cursor-pointer hover:bg-accent/60 ${r.archived ? "opacity-60" : ""}`} onClick={() => navigate(`/inventory/${r.id}`)}>
                      <td className={`${tdCls} font-medium`}>
                        <Link to={`/inventory/${r.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{r.unitNumber}</Link>
                        {r.archived && <span className="ml-2 text-xs text-muted-foreground">({t("inv.trailers.archived")})</span>}
                      </td>
                      <td className={tdCls}>{r.modelName ?? t("inv.common.dash")}</td>
                      <td className={tdCls}>{r.plate || t("inv.common.dash")}</td>
                      <td className={tdCls}><StatusBadge status={r.status} /></td>
                      <td className={`${tdCls} hidden md:table-cell`}>{r.homeLocation || t("inv.common.dash")}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.reeferEngineHours == null ? t("inv.common.dash") : formatNumber(r.reeferEngineHours)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </>
        )}
      </QueryBoundary>
    </>
  );
}
