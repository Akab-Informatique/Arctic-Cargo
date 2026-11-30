import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { DEPOTS, TRAILER_STATUSES, type Depot, type TrailerInput, type TrailerStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, NONE, PageHeader, Panel, QueryBoundary, SimpleSelect, isInt, numOrNull, numStr, str, useMutate } from "./shared";

interface FormState {
  unitNumber: string; modelId: string; vin: string; plate: string; year: string; reeferBrand: string; reeferModel: string;
  reeferSerial: string; reeferEngineHours: string; status: TrailerStatus; homeLocation: string; depot: string; notes: string;
}
const EMPTY: FormState = {
  unitNumber: "", modelId: NONE, vin: "", plate: "", year: "", reeferBrand: "", reeferModel: "", reeferSerial: "",
  reeferEngineHours: "", status: "available", homeLocation: "", depot: NONE, notes: "",
};

function TrailerForm({ id, initial }: { id?: string; initial: FormState }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [f, setF] = useState<FormState>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const models = useQuery({ queryKey: ["models"], queryFn: api.models.list });
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  const save = useMutate(
    (input: TrailerInput) => (id ? api.trailers.update(id, input) : api.trailers.create(input)),
    {
      invalidate: [["trailers"], ["trailer"], ["dashboard"]],
      success: t("common.saved"),
      onSuccess: (r) => navigate(`/inventory/${r.id}`),
    },
  );

  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.unitNumber.trim()) e.unitNumber = t("inv.common.required");
    if (f.year.trim() && (!isInt(f.year) || Number(f.year) < 1900 || Number(f.year) > 2100)) e.year = t("inv.trailers.yearInvalid");
    if (f.reeferEngineHours.trim() && (!isInt(f.reeferEngineHours) || Number(f.reeferEngineHours) < 0)) e.reeferEngineHours = t("inv.trailers.hoursInvalid");
    setErrors(e);
    if (Object.keys(e).length) return;
    save.mutate({
      unitNumber: f.unitNumber.trim(), modelId: f.modelId === NONE ? null : f.modelId, vin: f.vin.trim(), plate: f.plate.trim(),
      year: numOrNull(f.year), reeferBrand: f.reeferBrand.trim(), reeferModel: f.reeferModel.trim(), reeferSerial: f.reeferSerial.trim(),
      reeferEngineHours: numOrNull(f.reeferEngineHours), status: f.status, homeLocation: f.homeLocation.trim(), depot: f.depot === NONE ? null : (f.depot as Depot), notes: f.notes,
    });
  };

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <Panel title={t("inv.trailers.identification")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={`${t("inv.trailers.unitNumber")} *`} error={errors.unitNumber} htmlFor="unit">
            <Input id="unit" value={f.unitNumber} onChange={(e) => set("unitNumber", e.target.value)} maxLength={50} autoFocus />
          </Field>
          <Field label={t("inv.trailers.model")} htmlFor="model">
            <SimpleSelect
              id="model" value={f.modelId} onChange={(v) => set("modelId", v)}
              options={[{ value: NONE, label: t("inv.trailers.noModel") }, ...(models.data ?? []).map((m) => ({ value: m.id, label: m.name }))]}
            />
          </Field>
          <Field label={t("inv.trailers.year")} error={errors.year} htmlFor="year">
            <Input id="year" inputMode="numeric" value={f.year} onChange={(e) => set("year", e.target.value)} />
          </Field>
          <Field label={t("inv.trailers.plate")} htmlFor="plate">
            <Input id="plate" value={f.plate} onChange={(e) => set("plate", e.target.value)} maxLength={30} />
          </Field>
          <Field label={t("inv.trailers.vin")} htmlFor="vin" className="sm:col-span-2">
            <Input id="vin" value={f.vin} onChange={(e) => set("vin", e.target.value)} maxLength={50} />
          </Field>
        </div>
      </Panel>

      <Panel title={t("inv.trailers.reefer")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t("inv.trailers.reeferBrand")} htmlFor="rb"><Input id="rb" value={f.reeferBrand} onChange={(e) => set("reeferBrand", e.target.value)} /></Field>
          <Field label={t("inv.trailers.reeferModel")} htmlFor="rm"><Input id="rm" value={f.reeferModel} onChange={(e) => set("reeferModel", e.target.value)} /></Field>
          <Field label={t("inv.trailers.reeferSerial")} htmlFor="rs"><Input id="rs" value={f.reeferSerial} onChange={(e) => set("reeferSerial", e.target.value)} /></Field>
          <Field label={t("inv.trailers.reeferHours")} error={errors.reeferEngineHours} htmlFor="rh">
            <Input id="rh" inputMode="numeric" value={f.reeferEngineHours} onChange={(e) => set("reeferEngineHours", e.target.value)} />
          </Field>
        </div>
      </Panel>

      <Panel title={t("inv.trailers.state")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("inv.trailers.status")} htmlFor="status">
            <SimpleSelect
              id="status" value={f.status} onChange={(v) => set("status", v as TrailerStatus)}
              options={TRAILER_STATUSES.map((s) => ({ value: s, label: t(`inv.status.${s}`) }))}
            />
          </Field>
          <Field label={t("inv.trailers.location")} htmlFor="loc">
            <Input id="loc" value={f.homeLocation} onChange={(e) => set("homeLocation", e.target.value)} maxLength={200} />
          </Field>
          <Field label={t("inv.trailerDepot.label")} htmlFor="depot">
            <SimpleSelect
              id="depot" value={f.depot} onChange={(v) => set("depot", v)}
              options={[{ value: NONE, label: t("inv.depots.none") }, ...DEPOTS.map((d) => ({ value: d, label: t(`inv.depots.${d}`) }))]}
            />
          </Field>
          <Field label={t("inv.trailers.notes")} htmlFor="notes" className="sm:col-span-2">
            <Textarea id="notes" rows={4} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
          </Field>
        </div>
      </Panel>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(id ? `/inventory/${id}` : "/inventory")}>{t("common.cancel")}</Button>
        <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
      </div>
    </form>
  );
}

function EditLoader({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["trailer", id], queryFn: () => api.trailers.get(id) });
  return (
    <QueryBoundary query={q}>
      {(d) => (
        <TrailerForm
          key={id} id={id}
          initial={{
            unitNumber: d.unitNumber, modelId: d.modelId ?? NONE, vin: str(d.vin), plate: str(d.plate), year: numStr(d.year),
            reeferBrand: str(d.reeferBrand), reeferModel: str(d.reeferModel), reeferSerial: str(d.reeferSerial),
            reeferEngineHours: numStr(d.reeferEngineHours), status: d.status, homeLocation: str(d.homeLocation), depot: d.depot ?? NONE, notes: str(d.notes),
          }}
        />
      )}
    </QueryBoundary>
  );
}

export default function TrailerFormPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  return (
    <>
      <PageHeader title={id ? t("inv.trailers.editTitle") : t("inv.trailers.newTitle")} backTo={id ? `/inventory/${id}` : "/inventory"} />
      {id ? <EditLoader id={id} /> : <TrailerForm initial={EMPTY} />}
    </>
  );
}
