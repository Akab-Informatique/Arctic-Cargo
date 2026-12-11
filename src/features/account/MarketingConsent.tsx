import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import "./i18n";

/** Optional marketing-consent checkbox (CASL): never checked by default, wording says exactly what is agreed to. */
export function MarketingConsentBox({ checked, onChange, id = "f-marketing", disabled }: { checked: boolean; onChange: (v: boolean) => void; id?: string; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 rounded-lg border bg-white p-4 text-sm">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(c) => onChange(c === true)} className="mt-0.5 size-5" />
      <span>
        <span className="block font-medium text-navy">{t("acct.marketing.label")}</span>
        <span className="mt-0.5 block text-muted-foreground">{t("acct.marketing.hint")}</span>
      </span>
    </label>
  );
}
