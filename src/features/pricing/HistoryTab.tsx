import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { PricingVersion } from "@shared/pricingConfig";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, EmptyState, Panel, Pill, QueryBoundary, TableWrap, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate } from "@/features/inventory/shared";
import "./i18n";

const TONE = { draft: "info", published: "ok", archived: "muted" } as const;

export function HistoryTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["pricing", "versions"], queryFn: api.pricing.versions });
  const dlg = useDisclosure<PricingVersion>();
  const restore = useMutate((id: string) => api.pricing.restore(id), { invalidate: [["pricing"]], success: t("pricing.history.restored"), onSuccess: dlg.hide });
  return (
    <Panel title={t("pricing.history.title")}>
      <QueryBoundary query={q} rows={4}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("pricing.history.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("pricing.history.status")}</th>
                  <th className={thCls}>{t("pricing.history.createdBy")}</th>
                  <th className={thCls}>{t("pricing.history.createdAt")}</th>
                  <th className={thCls}>{t("pricing.history.publishedBy")}</th>
                  <th className={thCls}>{t("pricing.history.publishedAt")}</th>
                  <th className={thCls}>{t("pricing.history.notes")}</th>
                  {canEdit && <th className={thCls} />}
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id} className={trCls}>
                    <td className={tdCls}><Pill tone={TONE[v.status]}>{t(`pricing.history.statuses.${v.status}`)}</Pill></td>
                    <td className={tdCls}>{v.createdByName ?? "—"}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{formatDateTime(v.createdAt)}</td>
                    <td className={tdCls}>{v.publishedByName ?? "—"}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{v.publishedAt ? formatDateTime(v.publishedAt) : "—"}</td>
                    <td className={`${tdCls} max-w-xs truncate`} title={v.notes}>{v.notes || "—"}</td>
                    {canEdit && (
                      <td className={`${tdCls} text-right whitespace-nowrap`}>
                        <Button size="sm" variant="outline" onClick={() => dlg.show(v)}>{t("pricing.history.restore")}</Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
      <ConfirmDialog
        open={dlg.open} onOpenChange={(o) => !o && dlg.hide()} title={t("pricing.history.restoreTitle")} description={t("pricing.history.restoreText")}
        confirmLabel={t("pricing.history.restore")} destructive={false} pending={restore.isPending}
        onConfirm={() => dlg.value && restore.mutate(dlg.value.id)}
      />
    </Panel>
  );
}
