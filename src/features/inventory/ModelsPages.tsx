import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import type { ModelPricing, TrailerModel, TrailerModelInput } from "@/lib/types";
import { Can } from "@/components/Can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PhotoGallery } from "./PhotoGallery";
import {
  ConfirmDialog, EmptyState, Field, PageHeader, Panel, QueryBoundary, TableWrap, isNum, numOrNull, numStr, str,
  tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";

function dims(m: TrailerModel, dash: string) {
  const parts = [m.lengthFt != null ? `${m.lengthFt} pi` : null, m.widthFt != null ? `${m.widthFt} pi` : null].filter(Boolean);
  return parts.length ? parts.join(" × ") : dash;
}
function temps(m: TrailerModel, dash: string) {
  if (m.tempMinC == null && m.tempMaxC == null) return dash;
  return `${m.tempMinC ?? "?"} °C → ${m.tempMaxC ?? "?"} °C`;
}

export function ModelsListPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["models"], queryFn: api.models.list });
  const dash = t("inv.common.dash");
  return (
    <>
      <PageHeader
        title={t("pages.models")}
        actions={<Can module="models" action="edit"><Button asChild><Link to="/models/new"><Plus />{t("inv.models.newTitle")}</Link></Button></Can>}
      />
      <QueryBoundary query={q}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("inv.models.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.models.name")}</th>
                  <th className={thCls}>{t("inv.models.dimensions")}</th>
                  <th className={thCls}>{t("inv.models.tempRange")}</th>
                  <th className={`${thCls} hidden md:table-cell`}>{t("inv.models.description")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.id} className={`${trCls} hover:bg-accent/60`}>
                    <td className={`${tdCls} font-medium`}><Link to={`/models/${m.id}`} className="hover:underline">{m.name}</Link></td>
                    <td className={tdCls}>{dims(m, dash)}</td>
                    <td className={tdCls}>{temps(m, dash)}</td>
                    <td className={`${tdCls} hidden max-w-md truncate md:table-cell`}>{m.description || dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </>
  );
}

const PRICING_KEYS = ["weeklyMin", "extraDay", "month", "extraMonth", "cleaning"] as const;

interface FormState { name: string; description: string; lengthFt: string; widthFt: string; tempMinC: string; tempMaxC: string; capacityNotes: string; pricing: Record<(typeof PRICING_KEYS)[number], string> }

function ModelForm({ model }: { model?: TrailerModel }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const can = useCan();
  const readOnly = !can("models", "edit");
  const [f, setF] = useState<FormState>({
    name: model?.name ?? "", description: str(model?.description), lengthFt: numStr(model?.lengthFt), widthFt: numStr(model?.widthFt),
    tempMinC: numStr(model?.tempMinC), tempMaxC: numStr(model?.tempMaxC), capacityNotes: str(model?.capacityNotes),
    pricing: Object.fromEntries(PRICING_KEYS.map((k) => [k, numStr(model?.pricing?.[k])])) as FormState["pricing"],
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof FormState, v: string) => setF((s) => ({ ...s, [k]: v }));
  const del = useDisclosure();
  const inv = [["models"], ["model"], ["trailer"], ["trailers"]];

  const save = useMutate(
    (input: TrailerModelInput) => (model ? api.models.update(model.id, input) : api.models.create(input)),
    { invalidate: inv, success: t("common.saved"), onSuccess: (r) => navigate(`/models/${r.id}`) },
  );
  const remove = useMutate(() => api.models.remove(model!.id), {
    invalidate: inv, success: t("common.deleted"), onSuccess: () => navigate("/models", { replace: true }),
  });

  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = t("inv.common.required");
    for (const k of ["lengthFt", "widthFt", "tempMinC", "tempMaxC"] as const) if (!isNum(f[k])) e[k] = t("inv.models.numberInvalid");
    if (!e.tempMinC && !e.tempMaxC && f.tempMinC.trim() && f.tempMaxC.trim() && Number(f.tempMinC) > Number(f.tempMaxC)) e.tempMinC = t("inv.models.tempOrder");
    for (const k of PRICING_KEYS) if (!isNum(f.pricing[k]) || Number(f.pricing[k]) < 0) e[`p_${k}`] = t("inv.models.numberInvalid");
    setErrors(e);
    if (Object.keys(e).length) return;
    const pricing: ModelPricing = {};
    for (const k of PRICING_KEYS) if (f.pricing[k].trim() !== "") pricing[k] = Number(f.pricing[k]);
    save.mutate({
      pricing,
      name: f.name.trim(), description: f.description, lengthFt: numOrNull(f.lengthFt), widthFt: numOrNull(f.widthFt),
      tempMinC: numOrNull(f.tempMinC), tempMaxC: numOrNull(f.tempMaxC), capacityNotes: f.capacityNotes,
    });
  };

  return (
    <div className="space-y-5">
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <Panel>
          <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={`${t("inv.models.name")} *`} error={errors.name} htmlFor="mn" className="sm:col-span-2 lg:col-span-4">
              <Input id="mn" value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={200} />
            </Field>
            <Field label={t("inv.models.length")} error={errors.lengthFt} htmlFor="ml"><Input id="ml" inputMode="decimal" value={f.lengthFt} onChange={(e) => set("lengthFt", e.target.value)} /></Field>
            <Field label={t("inv.models.width")} error={errors.widthFt} htmlFor="mw"><Input id="mw" inputMode="decimal" value={f.widthFt} onChange={(e) => set("widthFt", e.target.value)} /></Field>
            <Field label={t("inv.models.tempMin")} error={errors.tempMinC} htmlFor="mt1"><Input id="mt1" inputMode="decimal" value={f.tempMinC} onChange={(e) => set("tempMinC", e.target.value)} /></Field>
            <Field label={t("inv.models.tempMax")} error={errors.tempMaxC} htmlFor="mt2"><Input id="mt2" inputMode="decimal" value={f.tempMaxC} onChange={(e) => set("tempMaxC", e.target.value)} /></Field>
            <Field label={t("inv.models.description")} htmlFor="md" className="sm:col-span-2 lg:col-span-4">
              <Textarea id="md" rows={3} value={f.description} onChange={(e) => set("description", e.target.value)} />
            </Field>
            <Field label={t("inv.models.capacity")} htmlFor="mc" className="sm:col-span-2 lg:col-span-4">
              <Textarea id="mc" rows={3} value={f.capacityNotes} onChange={(e) => set("capacityNotes", e.target.value)} />
            </Field>
            <div className="sm:col-span-2 lg:col-span-4">
              <h3 className="mb-1 text-sm font-medium">{t("inv.pricing.group")}</h3>
              <p className="mb-3 text-xs text-muted-foreground">{t("inv.pricing.hint")}</p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                {PRICING_KEYS.map((k) => (
                  <Field key={k} label={t(`inv.pricing.${k}`)} error={errors[`p_${k}`]} htmlFor={`mp-${k}`}>
                    <Input id={`mp-${k}`} inputMode="decimal" value={f.pricing[k]} onChange={(e) => setF((s) => ({ ...s, pricing: { ...s.pricing, [k]: e.target.value } }))} />
                  </Field>
                ))}
              </div>
            </div>
          </fieldset>
        </Panel>
        {!readOnly && (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => navigate("/models")}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
          </div>
        )}
      </form>

      <Panel title={t("inv.models.photos")}>
        {model ? (
          <PhotoGallery
            photos={model.photos ?? []} canEdit={!readOnly} invalidate={[["model"], ["models"]]}
            upload={(file) => api.models.addPhoto(model.id, file)} remove={(fid) => api.models.removePhoto(model.id, fid)}
          />
        ) : <p className="text-sm text-muted-foreground">{t("inv.models.saveFirst")}</p>}
      </Panel>

      {model && can("models", "delete") && (
        <div className="flex justify-end">
          <Button variant="destructive" onClick={() => del.show()}><Trash2 />{t("common.delete")}</Button>
        </div>
      )}
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.models.deleteTitle")}
        description={t("inv.models.deleteText", { name: model?.name ?? "" })} pending={remove.isPending} onConfirm={() => remove.mutate()}
      />
    </div>
  );
}

export function ModelNewPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("inv.models.newTitle")} backTo="/models" />
      <ModelForm />
    </>
  );
}

export function ModelDetailPage() {
  const { id = "" } = useParams();
  const q = useQuery({ queryKey: ["model", id], queryFn: () => api.models.get(id) });
  return (
    <QueryBoundary query={q}>
      {(m) => (
        <>
          <PageHeader title={m.name} backTo="/models" />
          <ModelForm key={m.id} model={m} />
        </>
      )}
    </QueryBoundary>
  );
}

