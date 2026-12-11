import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Check, Loader2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { formatBytes, formatDate } from "@/lib/format";
import { Turnstile, usePublicConfig, type TurnstileHandle } from "./Turnstile";
import { PublicApiError, publicApi, type BookingResponse, type PublicModel, type PublicQuoteResponse } from "./api";
import { fileProblem } from "./lib";
import "./i18n.quote";
import "@/features/account/i18n";
import ConditionsContent from "./ConditionsContent";
import { MarketingConsentBox } from "@/features/account/MarketingConsent";
import AddressFields, { EMPTY_ADDRESS, type AddressValue } from "./AddressFields";
import OptionsPicker, { cleanOptions, usePublicOptions } from "./OptionsPicker";
import { POSTAL_RE, money2, type QuoteInputs } from "./QuotePanel";

type FieldName =
  | "company" | "firstName" | "lastName" | "email" | "phone"
  | "billingStreet" | "billingCity" | "billingPostalCode"
  | "deliveryPostalCode" | "deliveryStreet" | "deliveryCity" | "deliveryTime" | "insuranceFile" | "consent";
const STEP_FIELDS: FieldName[][] = [
  ["email", "deliveryTime", "billingStreet", "billingCity", "billingPostalCode", "insuranceFile"],
  [],
  ["consent"],
];
const LAST = 2;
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
  /** Signed-in customer (the "create my account" box is then useless). */
  account?: { email: string } | null;
  /** The email was already given in the price step (or by the account): the form never asks for it again. */
  emailKnown?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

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
  const catalog = usePublicOptions();
  const chosenOptions = cleanOptions(p.inputs.options).map((o) => { const c = catalog.find((x) => x.id === o.id); return `${c ? c.name[lang] : o.id}${o.quantity > 1 ? ` × ${o.quantity}` : ""}`; });
  const [v, setV] = useState({
    deliveryTime: "10:00", notes: "", website: "",
  });
  // Billing follows the delivery address until the customer unticks "same as delivery".
  const [billingSame, setBillingSame] = useState(true);
  const [billingOwn, setBillingOwn] = useState<AddressValue>(EMPTY_ADDRESS);
  const deliveryAddr: AddressValue = { street: p.inputs.street, city: p.inputs.city, postalCode: p.inputs.postalCode, province: p.inputs.province, country: p.inputs.country };
  const billing = billingSame ? deliveryAddr : billingOwn;
  const composed = (a: AddressValue) => [a.street.trim(), a.city.trim(), [a.province, a.postalCode.trim().toUpperCase()].filter(Boolean).join(" "), a.country].filter(Boolean).join(", ");
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [createAccount, setCreateAccount] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [payMethod, setPayMethod] = useState<"card" | "transfer">("card");
  // The email typed in the price step (or known from the account) is never asked again: shown read-only, editable through "Modifier".
  const emailGiven = p.emailKnown && EMAIL_RE.test(p.inputs.email.trim());
  const [termsOpen, setTermsOpen] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formError, setFormError] = useState<{ code: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cfg = usePublicConfig();
  const [tsToken, setTsToken] = useState<string | null>(null);
  const tsRef = useRef<TurnstileHandle>(null);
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
      req("email", p.inputs.email);
      if (p.inputs.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.inputs.email.trim())) r.email = "email";
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.deliveryTime)) r.deliveryTime = v.deliveryTime ? "time" : "required";
      if (!billingSame) {
        req("billingStreet", billing.street);
        req("billingCity", billing.city);
        if (!billing.postalCode.trim()) r.billingPostalCode = "postalRequired";
        else if (!POSTAL_RE.test(billing.postalCode.trim())) r.billingPostalCode = "postalBad";
      }
      if (p.inputs.ownInsurance && !file) r.insuranceFile = "insuranceRequired";
      if (file) {
        const pr = fileProblem(file);
        if (pr) r.insuranceFile = pr === "type" ? "fileType" : "fileSize";
      }
    } else if (s === LAST && !consent) r.consent = "consent";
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
    if (step < LAST) return goNext();
    const all: Partial<Record<FieldName, string>> = { ...validate(0), ...validate(LAST) };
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
    fd.set("company", p.inputs.company.trim());
    fd.set("firstName", p.inputs.firstName.trim());
    fd.set("lastName", p.inputs.lastName.trim());
    fd.set("email", p.inputs.email.trim());
    fd.set("phone", p.inputs.phone.trim());
    fd.set("deliveryStreet", p.inputs.street.trim());
    fd.set("deliveryCity", p.inputs.city.trim());
    fd.set("deliveryPostalCode", p.inputs.postalCode.trim().toUpperCase());
    fd.set("deliveryProvince", p.inputs.province);
    fd.set("deliveryCountry", p.inputs.country);
    fd.set("billingStreet", billing.street.trim());
    fd.set("billingCity", billing.city.trim());
    fd.set("billingPostalCode", billing.postalCode.trim().toUpperCase());
    fd.set("billingProvince", billing.province);
    fd.set("billingCountry", billing.country);
    if (p.quoteResult?.outcome === "priced") {
      fd.set("quoteNumber", p.quoteResult.quote.number);
      fd.set("quoteToken", p.quoteResult.quote.token);
    }
    fd.set("deliveryTime", v.deliveryTime);
    fd.set("options", JSON.stringify(cleanOptions(p.inputs.options)));
    fd.set("hasOwnInsurance", p.inputs.ownInsurance ? "yes" : "no");
    if (file) fd.set("insuranceFile", file);
    fd.set("notes", v.notes.trim());
    fd.set("language", lang);
    fd.set("consent", "true");
    fd.set("paymentMethod", p.quoteResult?.outcome === "priced" && !p.model.priceHidden ? payMethod : "card");
    fd.set("marketingConsent", marketing ? "true" : "false");
    fd.set("createAccount", createAccount && !p.account ? "true" : "false");
    fd.set("website", v.website);
    if (cfg.enabled && !tsToken) return setFormError({ code: "captcha_required" });
    setSubmitting(true);
    setFormError(null);
    try {
      p.onDone(await publicApi.submit(fd, tsToken));
    } catch (err) {
      const pe = err instanceof PublicApiError ? err : new PublicApiError(0, "network", "network");
      let code = ["rate_limited", "captcha_required", "captcha_failed", "file_too_large", "file_type", "validation", "network"].includes(pe.code) ? pe.code : "error";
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
      // Turnstile tokens are single-use.
      setTsToken(null);
      tsRef.current?.reset();
    }
  }

  const stepLabels = [t("pub.form.sDetails"), t("pub.form.sOptions"), t("pub.form.s3")];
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
              <span className="sr-only sm:not-sr-only sm:truncate">{l}</span>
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
          {/* Everything already given in the price step is shown once, read-only. */}
          <div className="rounded-lg bg-[#EEF6FC] p-4 text-sm sm:col-span-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-navy">
                  {`${p.inputs.firstName.trim()} ${p.inputs.lastName.trim()}`}{p.inputs.company.trim() ? ` · ${p.inputs.company.trim()}` : ""}
                </p>
                <p className="mt-0.5">{p.inputs.phone}{emailGiven ? ` · ${p.inputs.email.trim()}` : ""}</p>
                <p className="mt-0.5">{composed(deliveryAddr)}</p>
                <p className="mt-0.5 text-muted-foreground">{p.inputs.ownInsurance ? t("pub.form.ownInsuranceYes") : t("pub.form.ownInsuranceNo")}</p>
              </div>
              <Button type="button" variant="link" className="h-auto shrink-0 p-0 text-navy" onClick={p.onBack}>
                {t("pub.form.edit")}
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t(p.model.kind === "box" ? "pub.form.pickupNoteBox" : "pub.form.pickupNote")}</p>
          </div>
          {!emailGiven && (
            <Field id="f-email" label={t("pub.form.email")} error={errors.email && e_("email")}>
              <Input {...aria("email")} className={input} type="email" inputMode="email" value={p.inputs.email} onChange={(e) => p.onInputs({ ...p.inputs, email: e.target.value })} autoComplete="email" />
            </Field>
          )}
          <Field id="f-deliveryTime" label={t("pub.form.deliveryTime")} error={errors.deliveryTime && e_("deliveryTime")}>
            <Input {...aria("deliveryTime")} className={input} type="time" value={v.deliveryTime} onChange={set("deliveryTime")} />
          </Field>
          {p.inputs.ownInsurance && (
            <div className="sm:col-span-2">
              <Field id="f-insuranceFile" label={t("pub.form.insuranceFileRequired")} hint={t("pub.form.insuranceHelp")} error={errors.insuranceFile && e_("insuranceFile")}>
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
          )}
          <fieldset className="space-y-3 sm:col-span-2">
            <legend className="sr-only">{t("pubq.addr.billingTitle")}</legend>
            <label className="flex cursor-pointer items-center gap-3 text-sm">
              <Checkbox checked={billingSame} onCheckedChange={(c) => { const same = c === true; if (!same && !billingOwn.street && !billingOwn.city) setBillingOwn(deliveryAddr); setBillingSame(same); }} className="size-5" />
              {t("pubq.addr.sameAsDelivery")}
            </label>
            {!billingSame && (
              <AddressFields
                idPrefix="f-billing"
                section="billing"
                value={billingOwn}
                onChange={setBillingOwn}
                errors={{
                  street: errors.billingStreet && e_("billingStreet"),
                  city: errors.billingCity && e_("billingCity"),
                  postalCode: errors.billingPostalCode && e_("billingPostalCode"),
                }}
              />
            )}
          </fieldset>
          <div className="sm:col-span-2">
            <Field id="f-notes" label={t("pub.form.notes")} optional>
              <Textarea id="f-notes" rows={2} className="bg-white text-base" value={v.notes} onChange={set("notes")} />
            </Field>
          </div>
        </div>
        <div className={cn("space-y-4", step !== 1 && "hidden")}>
          <p className="text-sm text-muted-foreground">{t("pub.form.optionsIntro")}</p>
          <OptionsPicker value={p.inputs.options} onChange={(options) => p.onInputs({ ...p.inputs, options })} />
          {!p.model.priceHidden && p.quoteResult?.outcome === "priced" && (
            <p className="rounded-lg bg-[#EEF6FC] p-3 text-sm font-medium text-navy">
              {t("pub.form.estimate")} : {money2(p.quoteResult.quote.total, lang)}
            </p>
          )}
          {p.model.priceHidden && <p className="text-sm text-muted-foreground">{t("pubq.priceConfirmed")}</p>}
        </div>

        <div className={cn("space-y-5", step !== LAST && "hidden")}>
          <dl className="grid gap-x-6 gap-y-3 rounded-lg bg-[#EEF6FC] p-4 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="font-medium text-navy">{t("pub.form.model")}</dt>
            <dd>{p.model.name}</dd>
            <dt className="font-medium text-navy">{t("pub.form.dates")}</dt>
            <dd>
              {dates} ({t("pub.result.length", { count: p.days })})
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.estimate")}</dt>
            <dd>
              {p.model.priceHidden ? t("pubq.priceConfirmed") : p.quoteResult?.outcome === "priced" ? `${money2(p.quoteResult.quote.total, lang)} (${t("pubq.quoteNo", { number: p.quoteResult.quote.number })})` : t("pub.form.estimateNone")}
            </dd>
            {chosenOptions.length > 0 && (
              <>
                <dt className="font-medium text-navy">{t("pubq.options.summary")}</dt>
                <dd>{chosenOptions.join(", ")}</dd>
              </>
            )}
            <dt className="font-medium text-navy">{t("pub.form.contact")}</dt>
            <dd>
              {`${p.inputs.firstName.trim()} ${p.inputs.lastName.trim()}`}{p.inputs.company.trim() ? ` · ${p.inputs.company.trim()}` : ""}
              <br />
              {p.inputs.email} · {p.inputs.phone}
            </dd>
            <dt className="font-medium text-navy">{t("pub.form.delivery")}</dt>
            <dd>
              {composed(deliveryAddr)} · {v.deliveryTime}
            </dd>
            {file && (
              <>
                <dt className="font-medium text-navy">{t("pub.form.insuranceFile")}</dt>
                <dd>{file.name}</dd>
              </>
            )}
            <dt className="font-medium text-navy">{t("pub.form.pickup")}</dt>
            <dd>{t("pub.form.pickupSameShort")}</dd>
          </dl>
          <p className="rounded-lg border-l-4 border-navy bg-white p-4 text-sm leading-relaxed">{t("pub.form.policy")}</p>
          {p.quoteResult?.outcome === "priced" && !p.model.priceHidden && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-semibold text-navy">{t("acct.bookpay.title")}</legend>
              {(["card", "transfer"] as const).map((m) => (
                <label key={m} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border bg-white p-4 text-sm", payMethod === m && "border-navy ring-1 ring-navy")}>
                  <input type="radio" name="paymentMethod" value={m} checked={payMethod === m} onChange={() => setPayMethod(m)} className="mt-1 size-4 accent-[#0D1C2C]" />
                  <span>
                    <span className="block font-medium text-navy">{t(`acct.bookpay.${m}`)}</span>
                    <span className="mt-0.5 block text-muted-foreground">{t(`acct.bookpay.${m}Hint`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {p.account ? (
            <p className="text-sm text-muted-foreground">{t("acct.book.signedIn", { email: p.account.email })}</p>
          ) : (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border bg-white p-4 text-sm">
              <Checkbox id="f-createAccount" checked={createAccount} onCheckedChange={(c) => setCreateAccount(c === true)} className="mt-0.5 size-5" />
              <span>
                <span className="block font-medium text-navy">{t("acct.book.createTitle")}</span>
                <span className="mt-0.5 block text-muted-foreground">{t("acct.book.createText")}</span>
              </span>
            </label>
          )}
          <MarketingConsentBox checked={marketing} onChange={setMarketing} />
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
              <span>
                {t("pub.form.consent", { link: "\u0000", interpolation: { escapeValue: false } }).split("\u0000").flatMap((part, i, a) => [
                  part,
                  i < a.length - 1 ? (
                    <button key={i} type="button" className="font-medium text-navy underline underline-offset-4" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setTermsOpen(true); }}>
                      {t("pub.form.consentLink")}
                    </button>
                  ) : null,
                ])}
              </span>
            </label>
            <Dialog open={termsOpen} onOpenChange={setTermsOpen}>
              <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
                <DialogHeader>
                  <DialogTitle>{t("pub.form.conditionsTitle")}</DialogTitle>
                  <DialogDescription className="sr-only">{t("pub.form.conditionsTitle")}</DialogDescription>
                </DialogHeader>
                <ConditionsContent lang={lang} />
                <a href={lang === "en" ? "/terms" : "/conditions"} target="_blank" rel="noopener" className="text-sm font-medium text-navy underline underline-offset-4">{t("pub.form.conditionsNewTab")}</a>
              </DialogContent>
            </Dialog>
            {errors.consent && (
              <p id="f-consent-err" className="mt-1.5 text-sm font-medium text-red-700">
                {e_("consent")}
              </p>
            )}
          </div>
        </div>

        {step === LAST && (
          <Turnstile ref={tsRef} lang={lang} onToken={(tok) => { setTsToken(tok); setFormError((f) => (f && f.code.startsWith("captcha_") ? null : f)); }} onExpire={() => setTsToken(null)} onError={() => setTsToken(null)} />
        )}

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
          {step < LAST ? (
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
