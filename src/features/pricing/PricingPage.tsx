import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { PricingConfig, PricingVersion } from "@shared/pricingConfig";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog, PageHeader, Pill, QueryBoundary, useDisclosure, useMutate } from "@/features/inventory/shared";
import { DeliveryTab, OverridesTab, QuoteTab, RatesTab, SeasonTab } from "./tabs";
import { OptionsTab } from "./OptionsTab";
import { SimulatorTab } from "./SimulatorTab";
import { HistoryTab } from "./HistoryTab";
import "./i18n";

type Marker = { lat: number; lng: number; label?: string } | null;
const TABS = ["rates", "delivery", "season", "overrides", "options", "quote", "sim", "history"] as const;
type Tab = (typeof TABS)[number];

function Editor({ published, draft }: { published: PricingVersion; draft: PricingVersion | null }) {
  const { t } = useTranslation();
  const canEdit = useCan()("pricing", "edit");
  const base = draft?.data ?? published.data;
  const baseJson = useMemo(() => JSON.stringify(base), [base]);
  const [cfg, setCfg] = useState<PricingConfig>(base);
  const [tab, setTab] = useState<Tab>("rates");
  const [marker, setMarker] = useState<Marker>(null);
  const [notes, setNotes] = useState("");
  const dirty = JSON.stringify(cfg) !== baseJson;
  const discardDlg = useDisclosure();
  const publishDlg = useDisclosure();
  const refresh = [["pricing"]];

  const save = useMutate(() => api.pricing.saveDraft(cfg, draft?.notes), { invalidate: refresh, success: t("pricing.saved") });
  const discard = useMutate(() => api.pricing.discardDraft(), { invalidate: refresh, success: t("pricing.discarded"), onSuccess: discardDlg.hide });
  const publish = useMutate(
    async () => {
      if (dirty || !draft) await api.pricing.saveDraft(cfg, notes.trim() || draft?.notes);
      return api.pricing.publish(notes.trim() || undefined);
    },
    { invalidate: refresh, success: t("pricing.published"), onSuccess: () => { publishDlg.hide(); setNotes(""); } },
  );

  const who = (name: string | null) => name ?? t("pricing.banner.unknownUser");
  return (
    <>
      <PageHeader
        title={t("pricing.title")} subtitle={t("pricing.subtitle")}
        actions={canEdit && (
          <>
            {(draft || dirty) && (
              <Button variant="outline" onClick={() => (draft ? discardDlg.show() : setCfg(base))}>
                {draft ? t("pricing.discard") : t("pricing.discardUnsavedOnly")}
              </Button>
            )}
            <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{t("pricing.save")}</Button>
            <Button disabled={(!draft && !dirty) || publish.isPending} onClick={() => publishDlg.show()}>{t("pricing.publish")}</Button>
          </>
        )}
      />
      <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card p-3 text-sm">
        <Pill tone="ok">{t("pricing.banner.published")}</Pill>
        <span className="text-muted-foreground">
          {published.publishedAt ? `${t("pricing.banner.on", { date: formatDateTime(published.publishedAt) })} ` : ""}
          {t("pricing.banner.by", { name: who(published.publishedByName) })}
        </span>
        {dirty ? <Pill tone="warning">{t("pricing.banner.draftUnsaved")}</Pill> : draft ? <Pill tone="info">{t("pricing.banner.draftSaved")}</Pill> : <span className="text-muted-foreground">{t("pricing.banner.noDraft")}</span>}
        {draft && !dirty && <span className="text-muted-foreground">{t("pricing.banner.editingDraft")}</span>}
        {!canEdit && <span className="text-muted-foreground">{t("pricing.readOnly")}</span>}
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <div className="overflow-x-auto">
          <TabsList>{TABS.map((k) => <TabsTrigger key={k} value={k}>{t(`pricing.tabs.${k}`)}</TabsTrigger>)}</TabsList>
        </div>
        <TabsContent value="rates" className="mt-4"><RatesTab cfg={cfg} set={setCfg} canEdit={canEdit} /></TabsContent>
        <TabsContent value="delivery" className="mt-4"><DeliveryTab cfg={cfg} set={setCfg} canEdit={canEdit} marker={marker} /></TabsContent>
        <TabsContent value="season" className="mt-4"><SeasonTab cfg={cfg} set={setCfg} canEdit={canEdit} /></TabsContent>
        <TabsContent value="overrides" className="mt-4"><OverridesTab cfg={cfg} set={setCfg} canEdit={canEdit} /></TabsContent>
        <TabsContent value="options" className="mt-4"><OptionsTab cfg={cfg} set={setCfg} canEdit={canEdit} /></TabsContent>
        <TabsContent value="quote" className="mt-4"><QuoteTab cfg={cfg} set={setCfg} canEdit={canEdit} /></TabsContent>
        <TabsContent value="sim" className="mt-4"><SimulatorTab hasDraft={!!draft} dirty={dirty} onMarker={setMarker} /></TabsContent>
        <TabsContent value="history" className="mt-4"><HistoryTab canEdit={canEdit} /></TabsContent>
      </Tabs>

      <ConfirmDialog
        open={discardDlg.open} onOpenChange={(o) => !o && discardDlg.hide()} title={t("pricing.discardTitle")} description={t("pricing.discardText")}
        confirmLabel={t("pricing.discard")} pending={discard.isPending} onConfirm={() => discard.mutate()}
      />
      <Dialog open={publishDlg.open} onOpenChange={(o) => !o && publishDlg.hide()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("pricing.publishTitle")}</DialogTitle>
            <DialogDescription>{t("pricing.publishText")}{dirty ? ` ${t("pricing.publishUnsaved")}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="pub-notes" className="text-sm font-medium">{t("pricing.publishNotes")}</label>
            <Textarea id="pub-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={publishDlg.hide} disabled={publish.isPending}>{t("common.cancel")}</Button>
            <Button onClick={() => publish.mutate()} disabled={publish.isPending}>{t("pricing.publish")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function PricingPage() {
  const q = useQuery({ queryKey: ["pricing", "config"], queryFn: api.pricing.config });
  return (
    <QueryBoundary query={q} rows={6}>
      {(c) => <Editor key={`${c.published.id}:${c.draft?.id ?? "-"}:${c.draft?.updatedAt ?? ""}`} published={c.published} draft={c.draft} />}
    </QueryBoundary>
  );
}

