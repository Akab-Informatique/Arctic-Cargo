import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { addTranslations } from "@/i18n";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field, Panel, QueryBoundary, useMutate } from "./shared";
import "../fleetmap/i18n";
import "./i18n.microsoft365";

addTranslations("fr", "translation", {
  company: {
    title: "Coordonnées de l'entreprise", saved: "Coordonnées enregistrées", help: "Affichées sur les soumissions, les contrats et le pied des courriels. Les champs vides sont omis.",
    name: "Raison sociale", street: "Adresse (rue)", city: "Ville", province: "Province", postal: "Code postal", phone: "Téléphone", email: "Courriel de facturation",
    neq: "NEQ", gst: "N° de TPS", qst: "N° de TVQ", website: "Site Web", emailInvalid: "Adresse courriel invalide.", nameRequired: "La raison sociale est requise.",
    bankTitle: "Paiement par virement", bankLabel: "Coordonnées bancaires pour les virements", bankHelp: "Affichées au client qui choisit « Je vais faire un virement » et incluses dans le courriel d'instructions (banque, transit, institution, compte, courriel Interac…). Vide : le client voit « coordonnées à venir, nous vous contacterons ». 500 caractères maximum.",
    removeFee: "Retirer la majoration carte pour les virements", removeFeeHelp: "Désactivé par défaut : le virement coûte le même prix que la carte. Activé : le montant du virement est recalculé sans la majoration de 3 %.",
  },
});
addTranslations("en", "translation", {
  company: {
    title: "Company information", saved: "Company information saved", help: "Shown on quotes, contracts and email footers. Empty fields are left out.",
    name: "Legal name", street: "Street address", city: "City", province: "Province", postal: "Postal code", phone: "Phone", email: "Billing email",
    neq: "NEQ", gst: "GST number", qst: "QST number", website: "Website", emailInvalid: "Invalid email address.", nameRequired: "The legal name is required.",
    bankTitle: "Bank transfer payment", bankLabel: "Bank details for transfers", bankHelp: "Shown to customers who choose \"I will make a bank transfer\" and included in the instructions email (bank, transit, institution, account, Interac email…). Empty: the customer sees \"bank details coming, we will contact you\". 500 characters maximum.",
    removeFee: "Remove the card markup for bank transfers", removeFeeHelp: "Off by default: a transfer costs the same as a card payment. On: the transfer amount is recalculated without the 3 % markup.",
  },
});

const FIELDS = [
  ["company_name", "name"], ["company_street", "street"], ["company_city", "city"], ["company_province", "province"], ["company_postal", "postal"],
  ["company_phone", "phone"], ["company_email", "email"], ["company_neq", "neq"], ["company_gst", "gst"], ["company_qst", "qst"], ["company_website", "website"],
] as const;
const DEFAULTS: Record<string, string> = { company_name: "Arctic Cargo", company_phone: "514-416-4500" };

function CompanyForm({ settings, canEdit }: { settings: Record<string, string>; canEdit: boolean }) {
  const { t } = useTranslation();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map(([k]) => [k, settings[k] ?? DEFAULTS[k] ?? ""])));
  const [err, setErr] = useState<{ k: string; msg: string } | null>(null);
  const [bank, setBank] = useState(settings.company_bank_details ?? "");
  const [depot, setDepot] = useState({ label: settings.fleet_depot_label ?? "", lat: settings.fleet_depot_lat ?? "", lng: settings.fleet_depot_lng ?? "" });
  const [calEmail, setCalEmail] = useState(settings.calendar_invite_email ?? "info@arctic-cargo.com");
  const [removeFee, setRemoveFee] = useState(settings.transfer_remove_card_fee === "true");
  const save = useMutate(
    () => api.settings.update({ ...settings, ...Object.fromEntries(FIELDS.map(([k]) => [k, v[k].trim()])), company_bank_details: bank.trim(), transfer_remove_card_fee: removeFee ? "true" : "false", calendar_invite_email: calEmail.trim(), fleet_depot_label: depot.label.trim(), fleet_depot_lat: depot.lat.trim(), fleet_depot_lng: depot.lng.trim() }),
    { invalidate: [["settings"]], success: t("company.saved") },
  );
  const submit = () => {
    if (!v.company_name.trim()) return setErr({ k: "company_name", msg: t("company.nameRequired") });
    if (v.company_email.trim() && !/^\S+@\S+\.\S+$/.test(v.company_email.trim())) return setErr({ k: "company_email", msg: t("company.emailInvalid") });
    if (calEmail.trim() && !/^\S+@\S+\.\S+$/.test(calEmail.trim())) return setErr({ k: "calendar_invite_email", msg: t("company.emailInvalid") });
    const la = Number(depot.lat), ln = Number(depot.lng), any = depot.lat.trim() || depot.lng.trim();
    if (any && (!depot.lat.trim() || !depot.lng.trim() || !Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180)) return setErr({ k: "fleet_depot_lat", msg: t("fleetSettings.invalid") });
    setErr(null);
    save.mutate();
  };
  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <p className="text-sm text-muted-foreground">{t("company.help")}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(([k, label]) => (
          <Field key={k} label={t(`company.${label}`)} htmlFor={k} error={err?.k === k ? err.msg : null}>
            <Input id={k} value={v[k]} disabled={!canEdit} maxLength={200} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-medium">{t("company.bankTitle")}</h3>
        <Field label={t("company.bankLabel")} htmlFor="company_bank_details" hint={t("company.bankHelp")}>
          <Textarea id="company_bank_details" rows={4} value={bank} disabled={!canEdit} maxLength={500} onChange={(e) => setBank(e.target.value)} />
        </Field>
        <div className="flex items-start gap-3">
          <Switch id="transfer_remove_card_fee" checked={removeFee} disabled={!canEdit} onCheckedChange={setRemoveFee} />
          <label htmlFor="transfer_remove_card_fee" className="text-sm"><span className="block font-medium">{t("company.removeFee")}</span><span className="block text-muted-foreground">{t("company.removeFeeHelp")}</span></label>
        </div>
      </div>
      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-medium">{t("company.calTitle")}</h3>
        <Field label={t("company.calLabel")} htmlFor="calendar_invite_email" hint={t("company.calHelp")} error={err?.k === "calendar_invite_email" ? err.msg : null}>
          <Input id="calendar_invite_email" type="email" value={calEmail} disabled={!canEdit} maxLength={200} onChange={(e) => setCalEmail(e.target.value)} />
        </Field>
      </div>
      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-medium">{t("fleetSettings.title")}</h3>
        <p className="text-sm text-muted-foreground">{t("fleetSettings.help")}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t("fleetSettings.label")} htmlFor="fleet_depot_label"><Input id="fleet_depot_label" value={depot.label} disabled={!canEdit} maxLength={200} onChange={(e) => setDepot({ ...depot, label: e.target.value })} /></Field>
          <Field label={t("fleetSettings.lat")} htmlFor="fleet_depot_lat" error={err?.k === "fleet_depot_lat" ? err.msg : null}><Input id="fleet_depot_lat" inputMode="decimal" value={depot.lat} disabled={!canEdit} placeholder="45.7768" onChange={(e) => setDepot({ ...depot, lat: e.target.value })} /></Field>
          <Field label={t("fleetSettings.lng")} htmlFor="fleet_depot_lng"><Input id="fleet_depot_lng" inputMode="decimal" value={depot.lng} disabled={!canEdit} placeholder="-74.0440" onChange={(e) => setDepot({ ...depot, lng: e.target.value })} /></Field>
        </div>
      </div>
      {canEdit && <div className="flex justify-end"><Button type="submit" disabled={save.isPending}>{t("common.save")}</Button></div>}
    </form>
  );
}

export function CompanySettings() {
  const { t } = useTranslation();
  const canEdit = useCan()("settings", "edit");
  const q = useQuery({ queryKey: ["settings"], queryFn: api.settings.get });
  return (
    <Panel title={t("company.title")}>
      <QueryBoundary query={q} rows={3}>{(s) => <CompanyForm settings={s} canEdit={canEdit} />}</QueryBoundary>
    </Panel>
  );
}
