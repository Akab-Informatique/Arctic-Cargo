import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { addTranslations } from "@/i18n";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Panel, QueryBoundary, useMutate } from "./shared";

addTranslations("fr", "translation", {
  company: {
    title: "Coordonnées de l'entreprise", saved: "Coordonnées enregistrées", help: "Affichées sur les soumissions, les contrats et le pied des courriels. Les champs vides sont omis.",
    name: "Raison sociale", street: "Adresse (rue)", city: "Ville", province: "Province", postal: "Code postal", phone: "Téléphone", email: "Courriel de facturation",
    neq: "NEQ", gst: "N° de TPS", qst: "N° de TVQ", website: "Site Web", emailInvalid: "Adresse courriel invalide.", nameRequired: "La raison sociale est requise.",
  },
});
addTranslations("en", "translation", {
  company: {
    title: "Company information", saved: "Company information saved", help: "Shown on quotes, contracts and email footers. Empty fields are left out.",
    name: "Legal name", street: "Street address", city: "City", province: "Province", postal: "Postal code", phone: "Phone", email: "Billing email",
    neq: "NEQ", gst: "GST number", qst: "QST number", website: "Website", emailInvalid: "Invalid email address.", nameRequired: "The legal name is required.",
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
  const save = useMutate(
    () => api.settings.update({ ...settings, ...Object.fromEntries(FIELDS.map(([k]) => [k, v[k].trim()])) }),
    { invalidate: [["settings"]], success: t("company.saved") },
  );
  const submit = () => {
    if (!v.company_name.trim()) return setErr({ k: "company_name", msg: t("company.nameRequired") });
    if (v.company_email.trim() && !/^\S+@\S+\.\S+$/.test(v.company_email.trim())) return setErr({ k: "company_email", msg: t("company.emailInvalid") });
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
