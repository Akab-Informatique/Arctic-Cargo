import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { OPTION_BILLINGS, optionsOf, withCardFee } from "@shared/pricingConfig";
import type { OptionBilling, PricingConfig, PricingOption } from "@shared/pricingConfig";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, Field, Panel, SimpleSelect } from "@/features/inventory/shared";
import { NumInput } from "./fields";
import "./i18n";
import "./i18n.options";

type Props = { cfg: PricingConfig; set: (next: PricingConfig) => void; canEdit: boolean };

export function OptionsTab({ cfg, set, canEdit }: Props) {
  const { t } = useTranslation();
  const list = optionsOf(cfg);
  const save = (next: PricingOption[]) => set({ ...cfg, options: next });
  const upd = (i: number, patch: Partial<PricingOption>) => save(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    save(next.map((x, k) => ({ ...x, sortOrder: (k + 1) * 10 })));
  };
  const add = () => {
    const used = new Set(list.map((x) => x.id));
    let n = list.length + 1;
    while (used.has(`option-${n}`)) n++;
    save([...list, {
      id: `option-${n}`, name: { fr: t("pricing.options.newName", { lng: "fr" }), en: t("pricing.options.newName", { lng: "en" }) }, description: { fr: "", en: "" },
      price: 0, billing: "flat", maxQuantity: 1, taxable: true, active: true, sortOrder: (list.length + 1) * 10,
    }]);
  };
  return (
    <Panel title={t("pricing.options.title")} actions={canEdit && <Button size="sm" variant="outline" onClick={add}><Plus />{t("pricing.options.add")}</Button>}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("pricing.options.help")}</p>
        {list.length === 0 ? <EmptyState text={t("pricing.options.empty")} /> : (
          <ul className="space-y-3">
            {list.map((x, i) => (
              <li key={x.id} role="group" aria-label={t("pricing.options.item", { n: i + 1 })} className="space-y-3 rounded-md border p-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("pricing.options.nameFr")} htmlFor={`o-nf-${i}`}>
                    <Input id={`o-nf-${i}`} value={x.name.fr} maxLength={200} disabled={!canEdit} onChange={(e) => upd(i, { name: { ...x.name, fr: e.target.value } })} />
                  </Field>
                  <Field label={t("pricing.options.nameEn")} htmlFor={`o-ne-${i}`}>
                    <Input id={`o-ne-${i}`} value={x.name.en} maxLength={200} disabled={!canEdit} onChange={(e) => upd(i, { name: { ...x.name, en: e.target.value } })} />
                  </Field>
                  <Field label={t("pricing.options.descFr")} htmlFor={`o-df-${i}`}>
                    <Textarea id={`o-df-${i}`} rows={2} value={x.description.fr} maxLength={1000} disabled={!canEdit} onChange={(e) => upd(i, { description: { ...x.description, fr: e.target.value } })} />
                  </Field>
                  <Field label={t("pricing.options.descEn")} htmlFor={`o-de-${i}`}>
                    <Textarea id={`o-de-${i}`} rows={2} value={x.description.en} maxLength={1000} disabled={!canEdit} onChange={(e) => upd(i, { description: { ...x.description, en: e.target.value } })} />
                  </Field>
                </div>
                <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_1fr_auto_auto]">
                  <Field label={t("pricing.options.id")} htmlFor={`o-id-${i}`}>
                    <Input id={`o-id-${i}`} value={x.id} readOnly disabled className="font-mono text-xs" />
                  </Field>
                  <Field label={t("pricing.options.price")} htmlFor={`o-p-${i}`} hint={t("pricing.options.billed", { price: formatMoney(withCardFee(x.price, cfg.rates.cardFeePct)) })}>
                    <NumInput id={`o-p-${i}`} value={x.price} disabled={!canEdit} onChange={(n) => upd(i, { price: n })} />
                  </Field>
                  <Field label={t("pricing.options.billing")} htmlFor={`o-b-${i}`}>
                    <SimpleSelect
                      id={`o-b-${i}`} value={x.billing} disabled={!canEdit} onChange={(v) => upd(i, { billing: v as OptionBilling })}
                      options={OPTION_BILLINGS.map((b) => ({ value: b, label: t(`pricing.options.billings.${b}`) }))}
                    />
                  </Field>
                  <Field label={t("pricing.options.maxQuantity")} htmlFor={`o-q-${i}`} hint={t("pricing.options.maxQuantityHint")}>
                    <NumInput id={`o-q-${i}`} min={0} value={x.maxQuantity} disabled={!canEdit} onChange={(n) => upd(i, { maxQuantity: Math.max(0, Math.round(n)) })} />
                  </Field>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch id={`o-t-${i}`} checked={x.taxable} disabled={!canEdit} onCheckedChange={(v) => upd(i, { taxable: v })} />
                    <Label htmlFor={`o-t-${i}`}>{t("pricing.options.taxable")}</Label>
                  </div>
                  <div className="flex items-center gap-2 pb-2">
                    <Switch id={`o-a-${i}`} checked={x.active} disabled={!canEdit} onCheckedChange={(v) => upd(i, { active: v })} />
                    <Label htmlFor={`o-a-${i}`}>{t("pricing.options.active")}</Label>
                  </div>
                </div>
                {canEdit && (
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="icon" aria-label={t("pricing.options.moveUp")} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                    <Button variant="ghost" size="icon" aria-label={t("pricing.options.moveDown")} disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                    <Button variant="ghost" size="icon" aria-label={t("pricing.options.remove")} onClick={() => save(list.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
