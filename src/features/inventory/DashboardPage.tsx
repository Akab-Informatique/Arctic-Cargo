import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, CalendarDays, FileWarning, Truck, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { formatDate, formatDateTime, todayKey } from "@/lib/format";
import { TRAILER_STATUSES, type Dashboard } from "@/lib/types";
import { useCan } from "@/lib/auth";
import "@/features/calendar/i18n.contract";
import { EmptyState, Panel, PageHeader, Pill, QueryBoundary, StatusBadge } from "./shared";

function Stat({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex size-10 items-center justify-center rounded-md bg-secondary text-navy">{icon}</div>
      <div>
        <div className="text-2xl font-light leading-none">{value}</div>
        <div className="mt-1 text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

function DashboardContent({ d }: { d: Dashboard }) {
  const { t } = useTranslation();
  const can = useCan();
  const total = TRAILER_STATUSES.reduce((n, s) => n + (d.trailersByStatus[s] ?? 0), 0);
  const today = todayKey();
  const overdueCount = d.maintenanceDue.filter((m) => m.overdue).length;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={t("inv.dash.rentalsToday")} value={d.rentalsToday} icon={<CalendarCheck className="size-5" />} />
        <Stat label={t("inv.dash.rentalsWeek")} value={d.rentalsThisWeek} icon={<CalendarDays className="size-5" />} />
        <Stat label={t("inv.dash.maintenanceDue")} value={d.maintenanceDue.length} icon={<Wrench className="size-5" />} />
        <Stat label={t("inv.dash.docsExpiring")} value={d.documentsExpiring.length} icon={<FileWarning className="size-5" />} />
      </div>

      {d.heldAlerts && d.heldAlerts.length > 0 ? (
        <Panel title={t("heldDash.title")} actions={<Pill tone="warning">{d.heldAlerts.length}</Pill>}>
          <ul className="divide-y">
            {d.heldAlerts.map((h) => (
              <li key={h.rentalId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <Link to={`/rentals/${h.rentalId}`} className="font-medium hover:underline">{h.unit}</Link>
                  <span className="ml-2 text-muted-foreground">{h.company}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{formatDate(h.startAt)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {h.contractUnsignedHours != null ? <Pill tone="warning">{t("heldDash.contractUnsigned", { h: h.contractUnsignedHours })}</Pill> : null}
                  {h.depositUnpaidHours != null ? <Pill tone="warning">{t("heldDash.depositUnpaid", { h: h.depositUnpaidHours })}</Pill> : null}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title={t("inv.dash.fleet")} actions={<span className="text-xs text-muted-foreground">{t("inv.dash.total", { count: total })}</span>}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TRAILER_STATUSES.map((s) => (
            <Link key={s} to={`/inventory?status=${s}`} className="flex items-center justify-between rounded-md border bg-background p-3 transition-colors hover:bg-accent">
              <StatusBadge status={s} />
              <span className="flex items-center gap-1.5 text-2xl font-light"><Truck className="size-4 text-muted-foreground" />{d.trailersByStatus[s] ?? 0}</span>
            </Link>
          ))}
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title={t("inv.dash.upcoming")}>
          {d.upcoming.length === 0 ? <EmptyState text={t("inv.dash.noUpcoming")} /> : (
            <ul className="divide-y">
              {d.upcoming.map((e, i) => (
                <li key={`${e.rentalId}-${e.type}-${i}`} className="flex items-start justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill tone={e.type === "delivery" ? "info" : "muted"}>{t(`inv.dash.${e.type}`)}</Pill>
                      <Link to={`/inventory/${e.trailerId}`} className="font-medium hover:underline">{e.trailerUnitNumber}</Link>
                      <Link to={`/customers/${e.customerId}`} className="text-muted-foreground hover:underline">{e.customerCompany}</Link>
                    </div>
                    {e.address && <div className="mt-0.5 truncate text-xs text-muted-foreground">{e.address}</div>}
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <div>{formatDateTime(e.at)}</div>
                    <div className="text-muted-foreground">{e.assignedTo || t("inv.dash.unassigned")}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title={t("inv.dash.maintenanceDue")}
          actions={can("maintenance", "view") && <Link to="/maintenance" className="text-xs text-primary hover:underline">{t("inv.dash.viewAll")}</Link>}
        >
          {d.maintenanceDue.length === 0 ? <EmptyState text={t("inv.dash.noMaintenance")} /> : (
            <ul className="divide-y">
              {d.maintenanceDue.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div className="min-w-0">
                    <Link to={`/inventory/${m.trailerId}`} className="font-medium hover:underline">{m.trailerUnitNumber}</Link>
                    <span className="ml-2 text-muted-foreground">{m.title || t(`inv.maint.dueTypes.${m.type}`)}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    {m.dueDate && <span>{t("inv.dash.dueOn", { date: formatDate(m.dueDate) })}</span>}
                    {m.overdue && <Pill tone="danger">{t("inv.dash.overdue")}</Pill>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {overdueCount > 0 && <p className="mt-2 text-xs text-destructive">{overdueCount} {t("inv.dash.overdue").toLowerCase()}</p>}
        </Panel>
      </div>

      <Panel title={t("inv.dash.docsExpiring")}>
        {d.documentsExpiring.length === 0 ? <EmptyState text={t("inv.dash.noDocs")} /> : (
          <ul className="divide-y">
            {d.documentsExpiring.map((doc) => {
              const expired = !!doc.expiresAt && doc.expiresAt < today;
              return (
                <li key={doc.id} className={`flex items-center justify-between gap-3 py-2 text-sm ${expired ? "text-destructive" : ""}`}>
                  <div className="min-w-0">
                    <Link to={`/inventory/${doc.trailerId}`} className="font-medium hover:underline">{doc.trailerUnitNumber}</Link>
                    <span className="ml-2 text-muted-foreground">{t(`inv.docs.types.${doc.type}`)} · {doc.title}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <span>{formatDate(doc.expiresAt)}</span>
                    {expired ? <Pill tone="danger">{t("inv.dash.expired")}</Pill> : <Pill tone="warning">{t("inv.docs.expiresSoon")}</Pill>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export default function DashboardPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  return (
    <>
      <PageHeader title={t("pages.dashboard")} />
      <QueryBoundary query={q}>{(d) => <DashboardContent d={d} />}</QueryBoundary>
    </>
  );
}
