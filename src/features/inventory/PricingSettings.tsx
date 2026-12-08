import "@/features/calendar/i18n.contract";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Field, Panel, QueryBoundary, useMutate } from "./shared";
import "@/features/pricing/i18n";
import "./i18n.pricing";
import "@/features/booking/i18n";

function TarifsForm({ settings, canEdit }: { settings: Record<string, string>; canEdit: boolean }) {
  const { t } = useTranslation();
  const [emails, setEmails] = useState(settings.notify_new_rental_emails ?? "");
  const [bookingEmails, setBookingEmails] = useState(settings.booking_request_emails ?? "info@arctic-cargo.com");
  const [showPrices, setShowPrices] = useState((settings.public_show_prices ?? "true") !== "false");
  const [showFewLeft, setShowFewLeft] = useState((settings.public_show_few_left ?? "false") === "true");
  const [holdHours, setHoldHours] = useState(settings.booking_hold_hours ?? "24");
  const [windowDays, setWindowDays] = useState(settings.public_max_window_days ?? "120");
  const [windowErr, setWindowErr] = useState<string | null>(null);
  const [alertHours, setAlertHours] = useState(settings.hold_alert_hours ?? "48");
  const [alertErr, setAlertErr] = useState<string | null>(null);
  const [holdErr, setHoldErr] = useState<string | null>(null);
  const [bookingErr, setBookingErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = useMutate(
    () => api.settings.update({
      ...settings,
      notify_new_rental_emails: emails.split(",").map((x) => x.trim()).filter(Boolean).join(", "),
      booking_request_emails: bookingEmails.split(",").map((x) => x.trim()).filter(Boolean).join(", "),
      booking_hold_hours: holdHours.trim(),
      hold_alert_hours: alertHours.trim(),
      public_max_window_days: windowDays.trim(),
      public_show_prices: showPrices ? "true" : "false",
      public_show_few_left: showFewLeft ? "true" : "false",
    }),
    { invalidate: [["settings"]], success: t("inv.tarifs.saved") },
  );
  const submit = () => {
    const list = emails.split(",").map((x) => x.trim()).filter(Boolean);
    if (list.some((x) => !/^\S+@\S+\.\S+$/.test(x))) return setErr(t("inv.tarifs.emailsInvalid"));
    const bList = bookingEmails.split(",").map((x) => x.trim()).filter(Boolean);
    if (bList.some((x) => !/^\S+@\S+\.\S+$/.test(x))) { setErr(null); return setBookingErr(t("inv.tarifs.emailsInvalid")); }
    if (!/^\d+$/.test(holdHours.trim()) || Number(holdHours) < 1 || Number(holdHours) > 720) { setErr(null); setBookingErr(null); return setHoldErr(t("inv.booking.holdHoursInvalid")); }
    if (!/^\d+$/.test(alertHours.trim()) || Number(alertHours) < 1 || Number(alertHours) > 720) { setErr(null); setBookingErr(null); setHoldErr(null); return setAlertErr(t("holdAlert.invalid")); }
    if (!/^\d+$/.test(windowDays.trim()) || Number(windowDays) < 1 || Number(windowDays) > 3650) { setErr(null); setBookingErr(null); setHoldErr(null); return setWindowErr(t("inv.booking.maxWindowInvalid")); }
    setErr(null);
    setBookingErr(null);
    setHoldErr(null);
    setWindowErr(null);
    setAlertErr(null);
    save.mutate();
  };
  return (
    <form className="space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <p className="rounded-md border bg-muted/50 p-3 text-sm text-muted-foreground">
        {t("pricing.settingsMoved")} <Link to="/pricing" className="font-medium text-primary underline">{t("pricing.settingsMovedLink")}</Link>
      </p>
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
        <Field label={t("holdAlert.label")} hint={t("holdAlert.help")} htmlFor="hold-alert-hours" error={alertErr}>
          <Input id="hold-alert-hours" inputMode="numeric" className="max-w-32" value={alertHours} disabled={!canEdit} onChange={(e) => setAlertHours(e.target.value)} />
        </Field>
        <Field label={t("inv.booking.maxWindow")} hint={t("inv.booking.maxWindowHelp")} htmlFor="max-window" error={windowErr}>
          <Input id="max-window" inputMode="numeric" className="max-w-32" value={windowDays} disabled={!canEdit} onChange={(e) => setWindowDays(e.target.value)} />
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
    </>
  );
}
