import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Check, Loader2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { formatBytes, formatDate } from "@/lib/format";
import { PublicApiError, publicApi, type BookingResponse, type PublicModel, type PublicQuoteResponse } from "./api";
import { fileProblem } from "./lib";
import "./i18n.quote";
import { POSTAL_RE, money2, type QuoteInputs } from "./QuotePanel";

type FieldName =
  | "company" | "contactName" | "email" | "phone" | "billingAddress"
  | "deliveryPostalCode" | "deliveryAddress" | "deliveryTime" | "pickupAddress" | "insuranceFile" | "consent";
const STEP_FIELDS: FieldName[][] = [
  ["company", "contactName", "email", "phone", "billingAddress"],
  ["deliveryPostalCode", "deliveryAddress", "deliveryTime", "pickupAddress", "insuranceFile"],
  ["consent"],
];
const stepOfField = (f: string) => STEP_FIELDS.findIndex((s) => (s as string[]).includes(f));

interface Props {
  model: PublicModel;
  inputs: QuoteInputs;
  onInputs: (v: QuoteInputs) => void;
  quoteResult: PublicQuoteResponse | undefined;
  start: string;
  end: string;
  days: number;
  onBack: () => void;
  onDone: (r: BookingResponse) => void;
}

function Field({ id, label, error, hint, children, optional }: { id: string; label: string; error?: string; hint?: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-navy">
        {label}
        {!optional && <span aria-hidden="true" className="text-red-700"> *</span>}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-err`} className="text-sm font-medium text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function BookingForm(p: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const [step, setStep] = useState(0);
  const [v, setV] = useState({
    company: "", contactName: "", email: "", phone: "", billingAddress: "",
    deliveryAddress: "", deliveryTime: "10:00", pickupAddress: "", notes: "", website: "",
  });
  const [pickupSame, setPickupSame] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<{ code: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const e_ = (k: FieldName) => (errors[k]?.startsWith("postal") ? t(`pubq.${errors[k]}`) : t(`pub.form.errors.${errors[k]}`, { defaultValue: errors[k] ?? "" }));
  const aria = (k: FieldName, hint?: boolean) => ({
    id: `f-${k}`,
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `f-${k}-err` : hint ? `f-${k}-hint` : undefined,
  });

  function focusField(k: string) {
    setTimeout(() => document.getElementById(`f-${k}`)?.focus(), 30);
  }

  function validate(s: number): Partial<Record<FieldName, string>> {
    const r: Partial<Record<FieldName, string>> = {};
    const req = (k: FieldName, val: string) => {
      if (!val.trim()) r[k] = "required";
    };
    if (s === 0) {
      req("company", v.company);
      req("contactName", v.contactName);
      req("email", v.email);
      if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim())) r.email = "email";
      req("phone", v.phone);
      if (v.phone.trim() && v.phone.replace(/\D/g, "").length < 7) r.phone = "phone";
      req("billingAddress", v.billingAddress);
    } else if (s === 1) {
      req("deliveryAddress", v.deliveryAddress);
      if (!p.inputs.postalCode.trim()) r.deliveryPostalCode = "postalRequired";
      else if (!POSTAL_RE.test(p.inputs.postalCode.trim())) r.deliveryPostalCode = "postalBad";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.deliveryTime)) r.deliveryTime = v.deliveryTime ? "time" : "required";
      if (!pickupSame) req("pickupAddress", v.pickupAddress);
      if (file) {
        const pr = fileProblem(file);
        if (pr) r.insuranceFile = pr === "type" ? "fileType" : "fileSize";
      }
    } else if (!consent) r.consent = "consent";
    return r;
  }

  function goNext() {
    const r = validate(step);
    setErrors(r);
    const first = Object.keys(r)[0];
    if (first) return focusField(first);
    setStep(step + 1);
    setFormError(null);
    setTimeout(() => headingRef.current?.focus(), 30);
  }
  function goPrev() {
    setStep(step - 1);
    setFormError(null);
    setTimeout(() => headingRef.current?.focus(), 30);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step < 2) return goNext();
    const all: Partial<Record<FieldName, string>> = { ...validate(0), ...validate(1), ...validate(2) };
    setErrors(all);
    const first = Object.keys(all)[0];
    if (first) {
      setStep(stepOfField(first));
      return focusField(first);
    }
    const fd = new FormData();
    fd.set("modelId", p.model.id);
    fd.set("startDate", p.start);
    fd.set("endDate", p.end);
    fd.set("company", v.company.trim());
    fd.set("contactName", v.contactName.trim());
    fd.set("email", v.email.trim());
    fd.set("phone", v.phone.trim());
    fd.set("billingAddress", v.billingAddress.trim());
    fd.set("deliveryAddress", v.deliveryAddress.trim());
    fd.set("deliveryPostalCode", p.inputs.postalCode.trim().toUpperCase());
    if (p.quoteResult?.outcome === "priced") {
      fd.set("quoteNumber", p.quoteResult.quote.number);
      fd.set("quoteToken", p.quoteResult.quote.token);
    }
    fd.set("deliveryTime", v.deliveryTime);
    fd.set("pickupAddress", pickupSame ? "" : v.pickupAddress.trim());
    fd.set("hasOwnInsurance", p.inputs.ownInsurance ? "yes" : "no");
    if (file) fd.set("insuranceFile", file);
    fd.set("notes", v.notes.trim());
    fd.set("language", lang);
    fd.set("consent", "true");
    fd.set("website", v.website);
    setSubmitting(true);
    setFormError(null);
    try {
      p.onDone(await publicApi.submit(fd));
    } catch (err) {
      const pe = err instanceof PublicApiError ? err : new PublicApiError(0, "network", "network");
      let code = ["rate_limited", "file_too_large", "file_type", "validation", "network"].includes(pe.code) ? pe.code : "error";
      if (pe.status === 413) code = "file_too_large";
      if (pe.code === "validation" && pe.issues.length) {
        const mapped: Partial<Record<FieldName, string>> = {};
        for (const i of pe.issues) {
          const key = String(i.path[0] ?? "");
          const name = (key === "insuranceFile" ? "insuranceFile" : key) as FieldName;
          if (stepOfField(name) >= 0 && !mapped[name]) mapped[name] = i.message;
        }
        const firstKey = Object.keys(mapped)[0];
        if (firstKey) {
          setErrors(mapped);
          setStep(stepOfField(firstKey));
          focusField(firstKey);
        }
      }
      setFormError({ code });
    } finally {
      setSubmitting(false);
    }
  }

  const stepLabels = [t("pub.form.s1"), t("pub.form.s2"), t("pub.form.s3")];
  const input = "h-11 bg-white text-base";
  const dates = p.start === p.end ? formatDate(p.start) : `${formatDate(p.start)} → ${formatDate(p.end)}`;

  return (
    <section aria-labelledby="pub-form-h" className="rounded-xl border bg-white p-5 shadow-sm sm:p-8">
      <Button type="button" variant="ghost" className="-ml-3 mb-2 h-11" onClick={p.onBack}>
        <ArrowLeft /> {t("pub.form.back")}
      </Button>
      <h2 id="pub-form-h" className="text-2xl font-semibold text-navy">
        {t("pub.form.title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {p.model.name} · {dates} · {t("pub.result.length", { count: p.days })}
      </p>

      <ol aria-label={t("pub.form.stepper")} className="my-6 flex gap-2">
        {stepLabels.map((l, i) => (
          <li key={l} aria-current={i === step ? "step" : undefined} className="min-w-0 flex-1">
            <div className={cn("h-1.5 rounded-full", i <= step ? "bg-navy" : "bg-[#C0DFF3]")} />
            <div className={cn("mt-2 flex items-center gap-2 text-sm", i === step ? "font-semibold text-navy" : "text-muted-foreground")}>
              <span
                aria-hidden="true"
                className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-xs", i < step ? "bg-navy text-white" : i === step ? "bg-primary text-navy" : "bg-muted")}
              >
                {i < step ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className="truncate">{l}</span>
            </div>
          </li>
        ))}
      </ol>

      <form onSubmit={submit} noValidate className="space-y-5">
        <h3 ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-navy outline-none">
          {stepLabels[step]} <span className="text-sm font-normal text-muted-foreground">({t("pub.form.stepOf", { n: step + 1 })})</span>
        </h3>

        {/* honeypot */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label>
            Website
            <input type="text" name="website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} />
          </label>
        </div>

        {Object.keys(errors).length > 0 && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            {t("pub.form.errors.summary")}
          </p>
        )}

        <div className={cn("grid gap-5 sm:grid-cols-2", step !== 0 && "hidden")}>
          <Field id="f-company" label={t("pub.form.company")} error={errors.company && e_("company")}>
            <Input {...aria("company")} className={input} value={v.company} onChange={set("company")} autoComplete="organization" />
          </Field>
          <Field id="f-contactName" label={t("pub.form.contactName")} error={errors.contactName && e_("contactName")}>
            <Input {...aria("contactName")} className={input} value={v.contactName} onChange={set("contactName")} autoComplete="name" />
          </Field>
          <Field id="f-email" label={t("pub.form.email")} error={errors.email && e_("email")}>
            <Input {...aria("email")} className={input} type="email" inputMode="email" value={v.email} onChange={set("email")} autoComplete="email" />
          </Field>
          <Field id="f-phone" label={t("pub.form.phone")} error={errors.phone && e_("phone")}>
            <Input {...aria("phone")} className={input} type="tel" inputMode="tel" value={v.phone} onChange={set("phone")} autoComplete="tel" />
          </Field>
          <div className="sm:col-span-2">
            <Field id="f-billingAddress" label={t("pub.form.billingAddress")} error={errors.billingAddress && e_("billingAddress")}>
              <Input {...aria("billingAddress")} className={input} value={v.billingAddress} onChange={set("billingAddress")} autoComplete="street-address" />
            </Field>
          </div>
        </div>

        <div className={cn("grid gap-5 sm:grid-cols-2", step !== 1 && "hidden")}>
          <Field id="f-deliveryPostalCode" label={t("pubq.postal")} error={errors.deliveryPostalCode && e_("deliveryPostalCode")}>
            <Input {...aria("deliveryPostalCode")} className={`${input} uppercase`} maxLength={7} autoComplete="postal-code" value={p.inputs.postalCode} onChange={(e) => p.onInputs({ ...p.inputs, postalCode: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field id="f-deliveryAddress" label={t("pub.form.deliveryAddress")} error={errors.deliveryAddress && e_("deliveryAddress")}>
              <Input {...aria("deliveryAddress")} className={input} value={v.deliveryAddress} onChange={set("deliveryAddress")} />
            </Field>
          </div>
          <Field id="f-deliveryTime" label={t("pub.form.deliveryTime")} error={errors.deliveryTime && e_("deliveryTime")}>
            <Input {...aria("deliveryTime")} className={input} type="time" value={v.deliveryTime} onChange={set("deliveryTime")} />
          </Field>
          <div className="flex items-end pb-2 sm:col-span-2">
            <label className="flex cursor-pointer items-center gap-3 text-sm">
              <Checkbox checked={pickupSame} onCheckedChange={(c) => setPickupSame(c === true)} className="size-5" />
              {t("pub.form.pickupSame")}
            </label>
          </div>
          {!pickupSame && (
            <div className="sm:col-span-2">
              <Field id="f-pickupAddress" label={t("pub.form.pickupAddress")} error={errors.pickupAddress && e_("pickupAddress")}>
                <Input {...aria("pickupAddress")} className={input} value={v.pickupAddress} onChange={set("pickupAddress")} />
              </Field>
            </div>
          )}
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-sm font-medium text-navy">{t("pub.form.insurance")}</legend>
            <div className="flex gap-3">
              {(["yes", "no"] as const).map((o) => (
                <label
                  key={o}
                  className={cn(
                    "flex h-11 min-w-24 cursor-pointer items-center justify-center gap-2 rounded-md border px-4 text-sm font-medium focus-within:ring-[3px] focus-within:ring-navy",
                    (p.inputs.ownInsurance ? "yes" : "no") === o ? "border-navy bg-navy text-white" : "bg-white hover:border-primary",
                  )}
                >
                  <input type="radio" name="hasOwnInsurance" value={o} checked={(p.inputs.ownInsurance ? "yes" : "no") === o} onChange={() => p.onInputs({ ...p.inputs, ownInsurance: o === "yes" })} className="sr-only" />
                  {t(`pub.form.${o}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="sm:col-span-2">
            <Field id="f-insuranceFile" label={t("pub.form.insuranceFile")} optional hint={t("pub.form.insuranceHelp")} error={errors.insuranceFile && e_("insuranceFile")}>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  {...aria("insuranceFile", true)}
                  ref={fileRef}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    const pr = f ? fileProblem(f) : null;
                    setErrors((s) => ({ ...s, insuranceFile: pr ? (pr === "type" ? "fileType" : "fileSize") : undefined }));
                  }}
                  className="block w-full min-w-0 rounded-md border bg-white p-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-[#C0DFF3] file:px-3 file:py-2 file:text-sm file:font-medium file:text-navy aria-[invalid=true]:border-red-600"
                />
                {file && (
                  <span className="flex items-center gap-2 text-sm">
                    <Paperclip className="size-4" aria-hidden="true" />
                    {file.name} ({formatBytes(file.size)})
                    <button
                      type="button"
                      className="rounded p-1 hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-navy"
                      aria-label={t("pub.form.removeFile")}
                      onClick={() => {
                        setFile(null);
                        if (fileRef.current) fileRef.current.value = "";
                        setErrors((s) => ({ ...s, insuranceFile: undefined }));
                      }}
                    >
                      <X className="size-4" />
                    </button>
                  </span>
                )}
              </div>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="f-notes" label={t("pub.form.notes")} optional>
              <Textarea id="f-notes" rows={3} className="bg-white text-base" value={v.notes} onChange={set("notes")} />
            </Field>
          </div>
        </div>

        <div className={cn("space-y-5", step !== 2 && "hidden")}>
          <dl className="grid gap-x-6 gap-y-3 rounded-lg bg-[#EEF6FC] p-4 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="font-medium text-navy">{t("pub.form.model")}</dt>
            <dd>{p.model.name}</dd>
            <dt className="font-medium text-navy">{t("pub.form.dates")}</dt>
            <dd>
              {dates} ({t("pub.result.length", { count: p.days })})
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.estimate")}</dt>
            <dd>
              {p.quoteResult?.outcome === "priced" ? `${money2(p.quoteResult.quote.total, lang)} (${t("pubq.quoteNo", { number: p.quoteResult.quote.number })})` : t("pub.form.estimateNone")}
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.contact")}</dt>
            <dd>
              {v.contactName} · {v.company}
              <br />
              {v.email} · {v.phone}
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.delivery")}</dt>
            <dd>
              {v.deliveryAddress} · {v.deliveryTime}
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.pickup")}</dt>
            <dd>{pickupSame ? t("pub.form.pickupSameShort") : v.pickupAddress}</dd>
          </dl>
          <p className="rounded-lg border-l-4 border-navy bg-white p-4 text-sm leading-relaxed">{t("pub.form.policy")}</p>
          <div>
            <label className="flex cursor-pointer items-start gap-3 text-sm font-medium">
              <Checkbox
                id="f-consent"
                checked={consent}
                onCheckedChange={(c) => setConsent(c === true)}
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={errors.consent ? "f-consent-err" : undefined}
                className="mt-0.5 size-5"
              />
              {t("pub.form.consent")}
            </label>
            {errors.consent && (
              <p id="f-consent-err" className="mt-1.5 text-sm font-medium text-red-700">
                {e_("consent")}
              </p>
            )}
          </div>
        </div>

        {formError && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <p>{t(`pub.form.server.${formError.code}`)}</p>
          </div>
        )}

        <div className="flex flex-wrap justify-between gap-3 pt-2">
          {step > 0 ? (
            <Button type="button" variant="outline" className="h-11" onClick={goPrev} disabled={submitting}>
              <ArrowLeft /> {t("pub.form.prev")}
            </Button>
          ) : (
            <span />
          )}
          {step < 2 ? (
            <Button type="button" className="h-11 px-8" onClick={goNext}>
              {t("pub.form.next")} <ArrowRight />
            </Button>
          ) : (
            <Button type="submit" className="h-11 px-8" disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {submitting ? t("pub.form.submitting") : t("pub.form.submit")}
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
