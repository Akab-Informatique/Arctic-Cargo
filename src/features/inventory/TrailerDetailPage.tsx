import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Pencil, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import type { Rental, TrailerDetail } from "@/lib/types";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PhotoGallery } from "./PhotoGallery";
import { MaintenanceSection } from "./MaintenanceParts";
import { DocumentsTab, PeriodsTab } from "./TrailerTabs";
import { ConfirmDialog, Panel, PageHeader, Pill, QueryBoundary, StatusBadge, useDisclosure, useMutate } from "./shared";

function Item({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || <span className="text-muted-foreground">—</span>}</dd>
    </div>
  );
}

function RentalLine({ r, can }: { r: Rental | null; can: boolean }) {
  const { t } = useTranslation();
  if (!r) return <span className="text-muted-foreground">{t("inv.trailers.noRental")}</span>;
  const label = `${r.customerCompany ?? ""} · ${formatDateTime(r.startAt)} → ${formatDateTime(r.endAt)}`;
  return can ? <Link to={`/rentals/${r.id}`} className="text-primary hover:underline">{label}</Link> : <span>{label}</span>;
}

function Detail({ d }: { d: TrailerDetail }) {
  const { t } = useTranslation();
  const can = useCan();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "info";
  const del = useDisclosure();
  const inv = [["trailers"], ["trailer"], ["dashboard"]];

  const archive = useMutate(() => (d.archived ? api.trailers.unarchive(d.id) : api.trailers.archive(d.id)), {
    invalidate: inv, success: d.archived ? t("inv.trailers.unarchivedToast") : t("inv.trailers.archivedToast"),
  });
  const remove = useMutate(() => api.trailers.remove(d.id), {
    invalidate: inv, success: t("common.deleted"), onSuccess: () => navigate("/inventory", { replace: true }),
  });

  const canEdit = can("trailers", "edit");
  const tabs: { key: string; label: string; show: boolean }[] = [
    { key: "info", label: t("inv.trailers.tabs.info"), show: true },
    { key: "photos", label: t("inv.trailers.tabs.photos"), show: true },
    { key: "documents", label: t("inv.trailers.tabs.documents"), show: can("documents", "view") },
    { key: "maintenance", label: t("inv.trailers.tabs.maintenance"), show: can("maintenance", "view") },
    { key: "periods", label: t("inv.trailers.tabs.periods"), show: can("calendar", "view") },
  ];

  return (
    <>
      <PageHeader
        backTo="/inventory"
        title={<span className="flex flex-wrap items-center gap-3">{d.unitNumber}<StatusBadge status={d.status} />{d.archived && <Pill tone="muted">{t("inv.trailers.archived")}</Pill>}</span>}
        subtitle={[d.model?.name, d.plate].filter(Boolean).join(" · ")}
        actions={
          <>
            {canEdit && <Button asChild variant="outline"><Link to={`/inventory/${d.id}/edit`}><Pencil />{t("common.edit")}</Link></Button>}
            {canEdit && (
              <Button variant="outline" disabled={archive.isPending} onClick={() => archive.mutate()}>
                {d.archived ? <ArchiveRestore /> : <Archive />}{d.archived ? t("inv.trailers.unarchive") : t("inv.trailers.archive")}
              </Button>
            )}
            {can("trailers", "delete") && <Button variant="destructive" onClick={() => del.show()}><Trash2 />{t("common.delete")}</Button>}
          </>
        }
      />

      <Tabs value={tab} onValueChange={(v) => { const n = new URLSearchParams(params); n.set("tab", v); setParams(n, { replace: true }); }}>
        <TabsList className="mb-4 flex-wrap">
          {tabs.filter((x) => x.show).map((x) => <TabsTrigger key={x.key} value={x.key}>{x.label}</TabsTrigger>)}
        </TabsList>

        <TabsContent value="info" className="space-y-5">
          <Panel title={t("inv.trailers.generalInfo")}>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Item label={t("inv.trailers.unitNumber")}>{d.unitNumber}</Item>
              <Item label={t("inv.trailers.model")}>{d.model ? (can("models", "view") ? <Link to={`/models/${d.model.id}`} className="text-primary hover:underline">{d.model.name}</Link> : d.model.name) : ""}</Item>
              <Item label={t("inv.trailers.plate")}>{d.plate}</Item>
              <Item label={t("inv.trailers.year")}>{d.year ?? ""}</Item>
              <Item label={t("inv.trailers.vin")}>{d.vin}</Item>
              <Item label={t("inv.trailers.status")}><StatusBadge status={d.status} /></Item>
              <Item label={t("inv.trailers.location")}>{d.homeLocation}</Item>
              <Item label={t("inv.trailerDepot.label")}>{d.depot ? t(`inv.depots.${d.depot}`) : ""}</Item>
            </dl>
          </Panel>
          <Panel title={t("inv.trailers.reefer")}>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Item label={t("inv.trailers.reeferBrand")}>{d.reeferBrand}</Item>
              <Item label={t("inv.trailers.reeferModel")}>{d.reeferModel}</Item>
              <Item label={t("inv.trailers.reeferSerial")}>{d.reeferSerial}</Item>
              <Item label={t("inv.trailers.reeferHours")}>{d.reeferEngineHours == null ? "" : `${formatNumber(d.reeferEngineHours)} h`}</Item>
            </dl>
          </Panel>
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title={t("inv.trailers.currentRental")}><RentalLine r={d.currentRental} can={can("rentals", "view")} /></Panel>
            <Panel title={t("inv.trailers.nextRental")}><RentalLine r={d.nextRental} can={can("rentals", "view")} /></Panel>
          </div>
          {d.notes && <Panel title={t("inv.trailers.notes")}><p className="whitespace-pre-wrap text-sm">{d.notes}</p></Panel>}
        </TabsContent>

        <TabsContent value="photos">
          <Panel title={t("inv.trailers.tabs.photos")}>
            <PhotoGallery
              photos={d.photos} canEdit={canEdit} invalidate={[["trailer"], ["trailers"]]}
              upload={(f) => api.trailers.addPhoto(d.id, f)} remove={(fid) => api.trailers.removePhoto(d.id, fid)}
            />
          </Panel>
        </TabsContent>
        {can("documents", "view") && <TabsContent value="documents"><DocumentsTab trailerId={d.id} /></TabsContent>}
        {can("maintenance", "view") && <TabsContent value="maintenance"><MaintenanceSection trailerId={d.id} /></TabsContent>}
        {can("calendar", "view") && <TabsContent value="periods"><PeriodsTab trailerId={d.id} /></TabsContent>}
      </Tabs>

      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.trailers.deleteTitle")}
        description={t("inv.trailers.deleteText", { unit: d.unitNumber })} pending={remove.isPending} onConfirm={() => remove.mutate()}
      />
    </>
  );
}

export default function TrailerDetailPage() {
  const { id = "" } = useParams();
  const q = useQuery({ queryKey: ["trailer", id], queryFn: () => api.trailers.get(id) });
  return <QueryBoundary query={q}>{(d) => <Detail d={d} />}</QueryBoundary>;
}
