import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import type { DeliveryZone } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  ConfirmDialog, EmptyState, Field, FormDialog, Panel, Pill, QueryBoundary, SimpleSelect, TableWrap,
  tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";
import "./i18n.pricing";
import "@/features/booking/i18n";

const NUM_KEYS = [
  ["price_weekly_min", "weeklyMin", "700"], ["price_extra_day", "extraDay", "100"], ["price_month", "month", "1700"],
  ["price_extra_month", "extraMonth", "1500"], ["price_cleaning", "cleaning", "60"], ["price_insurance_pct", "insurancePct", "16"],
  ["price_deposit_pct", "depositPct", "25"], ["balance_hours_before_start", "balanceHours", "48"],
] as const;
const TAX_KEYS = [["tax_tps_pct", "tps", "5"], ["tax_tvq_pct", "tvq", "9.975"]] as const;

const isNumber = (v: string) => v.trim() !== "" && Number.isFinite(Number(v.replace(",", ".")));
const clean = (v: string) => v.trim().replace(",", ".");

function TarifsForm({ settings, canEdit }: { settings: Record<string, string>; canEdit: boolean }) {
  const { t } = useTranslation();
  const keys = [...NUM_KEYS, ...TAX_KEYS];
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(keys.map(([k, , d]) => [k, settings[k] ?? d])));
  const [taxes, setTaxes] = useState((settings.taxes_enabled ?? "true") !== "false");
  const [emails, setEmails] = useState(settings.notify_new_rental_emails ?? "");
  const [bookingEmails, setBookingEmails] = useState(settings.booking_request_emails ?? "info@arctic-cargo.com");
  const [showPrices, setShowPrices] = useState((settings.public_show_prices ?? "true") !== "false");
  const [showFewLeft, setShowFewLeft] = useState((settings.public_show_few_left ?? "false") === "true");
  const [holdHours, setHoldHours] = useState(settings.booking_hold_hours ?? "24");
  const [holdErr, setHoldErr] = useState<string | null>(null);
  const [bookingErr, setBookingErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = useMutate(
    () => api.settings.update({
      ...settings,
      ...Object.fromEntries(keys.map(([k]) => [k, clean(v[k])])),
      taxes_enabled: taxes ? "true" : "false",
      notify_new_rental_emails: emails.split(",").map((x) => x.trim()).filter(Boolean).join(", "),
      booking_request_emails: bookingEmails.split(",").map((x) => x.trim()).filter(Boolean).join(", "),
      booking_hold_hours: holdHours.trim(),
      public_show_prices: showPrices ? "true" : "false",
      public_show_few_left: showFewLeft ? "true" : "false",
    }),
    { invalidate: [["settings"]], success: t("inv.tarifs.saved") },
  );
  const submit = () => {
    for (const [k, label] of keys.map(([k, l]) => [k, l] as const)) {
      if (!isNumber(v[k]) || Number(clean(v[k])) < 0) return setErr(t("inv.tarifs.invalid", { field: t(`inv.tarifs.${label}`) }));
    }
    const list = emails.split(",").map((x) => x.trim()).filter(Boolean);
    if (list.some((x) => !/^\S+@\S+\.\S+$/.test(x))) return setErr(t("inv.tarifs.emailsInvalid"));
    const bList = bookingEmails.split(",").map((x) => x.trim()).filter(Boolean);
    if (bList.some((x) => !/^\S+@\S+\.\S+$/.test(x))) { setErr(null); return setBookingErr(t("inv.tarifs.emailsInvalid")); }
    if (!/^\d+$/.test(holdHours.trim()) || Number(holdHours) < 1 || Number(holdHours) > 720) { setErr(null); setBookingErr(null); return setHoldErr(t("inv.booking.holdHoursInvalid")); }
    setErr(null);
    setBookingErr(null);
    setHoldErr(null);
    save.mutate();
  };
  const num = ([k, label]: readonly [string, string, string]) => (
    <Field key={k} label={t(`inv.tarifs.${label}`)} htmlFor={k}>
      <Input id={k} inputMode="decimal" value={v[k]} disabled={!canEdit} onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value }))} />
    </Field>
  );
  return (
    <form className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{NUM_KEYS.map(num)}</div>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="taxes" checked={taxes} disabled={!canEdit} onCheckedChange={setTaxes} />
          <Label htmlFor="taxes">{t("inv.tarifs.taxesEnabled")}</Label>
        </div>
        {taxes && <div className="grid max-w-md gap-4 sm:grid-cols-2">{TAX_KEYS.map(num)}</div>}
      </div>
      <Field label={t("inv.tarifs.notifyEmails")} hint={t("inv.tarifs.notifyHelp")} htmlFor="notify" error={err}>
        <Input id="notify" value={emails} disabled={!canEdit} onChange={(e) => setEmails(e.target.value)} placeholder="a@exemple.com, b@exemple.com" />
      </Field>
      <div className="space-y-3">
        <h3 className="text-sm font-medium">{t("inv.booking.title")}</h3>
        <Field label={t("inv.booking.emails")} hint={t("inv.booking.emailsHelp")} htmlFor="booking-emails" error={bookingErr}>
          <Input id="booking-emails" value={bookingEmails} disabled={!canEdit} onChange={(e) => setBookingEmails(e.target.value)} placeholder="info@arctic-cargo.com" />
        </Field>
        <Field label={t("inv.booking.holdHours")} hint={t("inv.booking.holdHoursHelp")} htmlFor="hold-hours" error={holdErr}>
          <Input id="hold-hours" inputMode="numeric" className="max-w-32" value={holdHours} disabled={!canEdit} onChange={(e) => setHoldHours(e.target.value)} />
        </Field>
        <div className="flex items-start gap-2">
          <Switch id="show-prices" checked={showPrices} disabled={!canEdit} onCheckedChange={setShowPrices} className="mt-0.5" />
          <div><Label htmlFor="show-prices">{t("inv.booking.showPrices")}</Label><p className="text-xs text-muted-foreground">{t("inv.booking.showPricesHelp")}</p></div>
        </div>
        <div className="flex items-start gap-2">
          <Switch id="show-few-left" checked={showFewLeft} disabled={!canEdit} onCheckedChange={setShowFewLeft} className="mt-0.5" />
          <div><Label htmlFor="show-few-left">{t("inv.booking.showFewLeft")}</Label><p className="text-xs text-muted-foreground">{t("inv.booking.showFewLeftHelp")}</p></div>
        </div>
      </div>
      {canEdit && <div className="flex justify-end"><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>}
    </form>
  );
}

const DEPOT_OTHER = "__other__";

function ZoneDialog({ zone, onClose }: { zone: DeliveryZone | null; onClose: () => void }) {
  const { t } = useTranslation();
  const known = ["saint-jerome", "lanoraie"];
  const initialDepot = zone ? (known.includes(zone.depot) ? zone.depot : zone.depot ? DEPOT_OTHER : "saint-jerome") : "saint-jerome";
  const label = (d: string) => t(`inv.depots.${d}`);
  const [name, setName] = useState(zone?.name ?? "");
  const [depotSel, setDepotSel] = useState(initialDepot);
  const [depotText, setDepotText] = useState(zone && !known.includes(zone.depot) ? zone.depot : "");
  const [fee, setFee] = useState(zone ? String(zone.fee) : "");
  const [travel, setTravel] = useState(zone ? String(zone.travelMinutes) : "");
  const [active, setActive] = useState(zone?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const m = useMutate(
    (i: { name: string; depot: string; fee: number; travelMinutes: number; active: boolean }) => (zone ? api.deliveryZones.update(zone.id, i) : api.deliveryZones.create(i)),
    { invalidate: [["delivery-zones"]], success: t("inv.zones.saved"), onSuccess: onClose },
  );
  const submit = () => {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = t("inv.common.required");
    if (!isNumber(fee) || Number(clean(fee)) < 0) e.fee = t("inv.zones.numberInvalid");
    if (!isNumber(travel) || Number(clean(travel)) < 0) e.travel = t("inv.zones.numberInvalid");
    const depot = depotSel === DEPOT_OTHER ? depotText.trim() : depotSel;
    if (!depot) e.depot = t("inv.common.required");
    setErrors(e);
    if (Object.keys(e).length) return;
    m.mutate({ name: name.trim(), depot, fee: Number(clean(fee)), travelMinutes: Math.round(Number(clean(travel))), active });
  };
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={zone ? t("inv.zones.edit") : t("inv.zones.new")} pending={m.isPending} onSubmit={submit}>
      <Field label={`${t("inv.zones.name")} *`} error={errors.name} htmlFor="zn"><Input id="zn" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("inv.zones.depot")} error={errors.depot} htmlFor="zd">
          <SimpleSelect
            id="zd" value={depotSel} onChange={setDepotSel}
            options={[...known.map((d) => ({ value: d, label: label(d) })), { value: DEPOT_OTHER, label: t("inv.zones.depotOther") }]}
          />
        </Field>
        {depotSel === DEPOT_OTHER && (
          <Field label={t("inv.zones.depotCustom")} htmlFor="zdt"><Input id="zdt" value={depotText} maxLength={200} onChange={(e) => setDepotText(e.target.value)} /></Field>
        )}
        <Field label={t("inv.zones.fee")} error={errors.fee} htmlFor="zf"><Input id="zf" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>
        <Field label={t("inv.zones.travel")} error={errors.travel} htmlFor="zt"><Input id="zt" inputMode="numeric" value={travel} onChange={(e) => setTravel(e.target.value)} /></Field>
      </div>
      <div className="flex items-center gap-2"><Switch id="za" checked={active} onCheckedChange={setActive} /><Label htmlFor="za">{t("inv.zones.active")}</Label></div>
    </FormDialog>
  );
}

function ZonesCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["delivery-zones"], queryFn: () => api.deliveryZones.list() });
  const dialog = useDisclosure<DeliveryZone | "new">();
  const del = useDisclosure<DeliveryZone>();
  const onDelete = async () => {
    const z = del.value;
    if (!z) return;
    try {
      await api.deliveryZones.remove(z.id);
      toast.success(t("common.deleted"));
      del.hide();
      void q.refetch();
    } catch (e) {
      if (e instanceof ApiError && e.code === "zone_in_use") { toast.error(t("inv.zones.inUse")); del.hide(); } else toast.error(e instanceof Error ? e.message : t("common.error"));
    }
  };
  const depotName = (d: string) => (["saint-jerome", "lanoraie"].includes(d) ? t(`inv.depots.${d}`) : d);
  return (
    <Panel title={t("inv.zones.title")} actions={canEdit && <Button size="sm" onClick={() => dialog.show("new")}><Plus />{t("inv.zones.new")}</Button>}>
      <QueryBoundary query={q} rows={3}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("inv.zones.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.zones.name")}</th>
                  <th className={thCls}>{t("inv.zones.depot")}</th>
                  <th className={thCls}>{t("inv.zones.fee")}</th>
                  <th className={thCls}>{t("inv.zones.travel")}</th>
                  <th className={thCls}>{t("inv.zones.active")}</th>
                  {canEdit && <th className={thCls} />}
                </tr>
              </thead>
              <tbody>
                {rows.map((z) => (
                  <tr key={z.id} className={trCls}>
                    <td className={`${tdCls} font-medium`}>{z.name}</td>
                    <td className={tdCls}>{depotName(z.depot)}</td>
                    <td className={tdCls}>{formatMoney(z.fee)}</td>
                    <td className={tdCls}>{z.travelMinutes}</td>
                    <td className={tdCls}><Pill tone={z.active ? "ok" : "muted"}>{z.active ? t("inv.zones.active") : t("inv.zones.inactive")}</Pill></td>
                    {canEdit && (
                      <td className={`${tdCls} text-right whitespace-nowrap`}>
                        <Button variant="ghost" size="icon-sm" aria-label={t("common.edit")} onClick={() => dialog.show(z)}><Pencil /></Button>
                        <Button variant="ghost" size="icon-sm" aria-label={t("common.delete")} onClick={() => del.show(z)}><Trash2 /></Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
      {dialog.open && <ZoneDialog zone={dialog.value === "new" ? null : (dialog.value as DeliveryZone)} onClose={dialog.hide} />}
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.zones.deleteTitle")}
        description={t("inv.zones.deleteText", { name: del.value?.name ?? "" })} onConfirm={() => void onDelete()}
      />
    </Panel>
  );
}

export function PricingSettings() {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("settings", "edit");
  const q = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  return (
    <>
      <Panel title={t("inv.tarifs.title")}>
        <QueryBoundary query={q} rows={3}>{(s) => <TarifsForm settings={s} canEdit={canEdit} />}</QueryBoundary>
      </Panel>
      <ZonesCard canEdit={canEdit} />
    </>
  );
}
