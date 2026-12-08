import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Mail, PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate } from "@/lib/format";
import "./i18n.quote";
import type { SelectedOption } from "./OptionsPicker";
import AddressFields, { EMPTY_ADDRESS } from "./AddressFields";
import { Turnstile, usePublicConfig, type TurnstileHandle } from "./Turnstile";
import { PublicApiError, publicApi, type PublicQuote, type PublicQuoteResponse } from "./api";

export const POSTAL_RE = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;

export function money2(n: number, lang: string): string {
  return new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n);
}

export interface QuoteInputs {
  firstName: string;
  lastName: string;
  phone: string;
  company: string;
  /** Customer email, typed once: shared by the emailed quote box and the booking form. */
  email: string;
  postalCode: string;
  street: string;
  city: string;
  province: string;
  country: string;
  ownInsurance: boolean;
  options: SelectedOption[];
}

export const EMPTY_INPUTS: QuoteInputs = { firstName: "", lastName: "", phone: "", company: "", email: "", ...EMPTY_ADDRESS, ownInsurance: false, options: [] };

/** North American numbers accepted in any format: at least 10 digits. */
export const phoneOk = (s: string) => s.replace(/\D/g, "").length >= 10;
export const contactOk = (i: QuoteInputs) => i.firstName.trim() !== "" && i.lastName.trim() !== "" && phoneOk(i.phone);
/** Everything needed before a price may be requested or shown. */
export const quoteReady = (i: QuoteInputs) => contactOk(i) && POSTAL_RE.test(i.postalCode.trim()) && i.street.trim() !== "" && i.city.trim() !== "" && i.province !== "" && i.country !== "";

interface Props {
  inputs: QuoteInputs;
  onInputs: (v: QuoteInputs) => void;
  loading: boolean;
  error: unknown;
  result: PublicQuoteResponse | undefined;
  /** Anti-robot widget block, shown before the first quote. */
  captcha?: React.ReactNode;
  /** Request-only model: no price, no options; a callback message instead. */
  priceHidden?: boolean;
}

export default function QuotePanel({ inputs, onInputs, loading, error, result, captcha, priceHidden }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const postalOk = POSTAL_RE.test(inputs.postalCode.trim());
  const [touched, setTouched] = useState(false);
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const blur = (k: string) => () => setSeen((s) => ({ ...s, [k]: true }));
  const ready = quoteReady(inputs);
  const err: Record<string, string> = {
    firstName: seen.firstName && !inputs.firstName.trim() ? t("pubq.errRequired") : "",
    lastName: seen.lastName && !inputs.lastName.trim() ? t("pubq.errRequired") : "",
    phone: seen.phone ? (!inputs.phone.trim() ? t("pubq.errRequired") : !phoneOk(inputs.phone) ? t("pubq.errPhone") : "") : "",
    street: seen.street && !inputs.street.trim() ? t("pubq.errRequired") : "",
    city: seen.city && !inputs.city.trim() ? t("pubq.errRequired") : "",
  };
  const textField = (k: "firstName" | "lastName" | "phone" | "company", label: string, opts: { required?: boolean; autoComplete: string; type?: string; inputMode?: "tel" }) => (
    <div className="space-y-1.5">
      <label htmlFor={`pq-${k}`} className="block text-sm font-medium text-navy">
        {label}
        {opts.required ? <span aria-hidden="true" className="text-red-700"> *</span> : null}
      </label>
      <Input
        id={`pq-${k}`}
        required={opts.required}
        aria-required={opts.required ? "true" : undefined}
        aria-invalid={err[k] ? true : undefined}
        aria-describedby={err[k] ? `pq-${k}-err` : undefined}
        className="h-11 bg-white text-base"
        type={opts.type}
        inputMode={opts.inputMode}
        autoComplete={opts.autoComplete}
        value={inputs[k]}
        onBlur={blur(k)}
        onChange={(e) => onInputs({ ...inputs, [k]: e.target.value })}
      />
      {err[k] ? <p id={`pq-${k}-err`} className="text-sm font-medium text-red-700">{err[k]}</p> : null}
    </div>
  );
  const serverBad = error instanceof PublicApiError && error.code === "bad_postal_code";
  const badPostal = (touched && inputs.postalCode.trim() !== "" && !postalOk) || serverBad;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {textField("firstName", t("pubq.firstName"), { required: true, autoComplete: "given-name" })}
        {textField("lastName", t("pubq.lastName"), { required: true, autoComplete: "family-name" })}
        {textField("phone", t("pubq.phone"), { required: true, autoComplete: "tel", type: "tel", inputMode: "tel" })}
        {textField("company", t("pubq.company"), { autoComplete: "organization" })}
        <div className="sm:col-span-2">
          <AddressFields
            idPrefix="pq-delivery"
            section="shipping"
            value={{ street: inputs.street, city: inputs.city, postalCode: inputs.postalCode, province: inputs.province, country: inputs.country }}
            onChange={(a) => onInputs({ ...inputs, ...a })}
            errors={{ street: err.street, city: err.city, postalCode: badPostal ? t("pubq.badPostal") : "" }}
            onBlurField={(k) => (k === "postalCode" ? setTouched(true) : blur(k)())}
            postalHint={t("pubq.postalHint")}
          />
        </div>
        <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
          <Checkbox checked={inputs.ownInsurance} onCheckedChange={(c) => onInputs({ ...inputs, ownInsurance: c === true })} className="size-5" />
          {t("pubq.ownInsurance")}
        </label>
      </div>

      {captcha}
      <div aria-live="polite" aria-busy={loading}>
        {!ready ? (
          <p className="text-sm text-muted-foreground">{t("pubq.needFields")}</p>
        ) : loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t("pubq.loading")}
          </p>
        ) : priceHidden && !error ? (
          <div role="status" className="flex gap-3 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-navy">
            <PhoneCall className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <p>{t("pubq.priceConfirmed")}</p>
          </div>
        ) : serverBad ? null : error ? (
          <p role="alert" className="text-sm font-medium text-red-700">
            {t("pubq.error")}
          </p>
        ) : result?.outcome === "callback" ? (
          <div role="status" className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <PhoneCall className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">{t("pubq.callbackTitle")}</p>
              <p className="mt-1">{t("pubq.callbackBody")}</p>
            </div>
          </div>
        ) : result?.outcome === "priced" ? (
          <QuoteBreakdown quote={result.quote} disclaimer={result.disclaimer} lang={lang} email={inputs.email} onEmail={(email) => onInputs({ ...inputs, email })} />
        ) : null}
      </div>
    </div>
  );
}

function QuoteBreakdown({ quote: q, disclaimer, lang, email, onEmail }: { quote: PublicQuote; disclaimer: string; lang: "fr" | "en"; email: string; onEmail: (v: string) => void }) {
  const { t } = useTranslation();
  const pre = q.lines.filter((l) => l.kind !== "tps" && l.kind !== "tvq");
  const taxes = q.lines.filter((l) => l.kind === "tps" || l.kind === "tvq");
  const row = "flex items-baseline justify-between gap-4 py-1.5 text-sm";
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t("pubq.quoteNo", { number: q.number })} · {t("pubq.validUntil", { date: formatDate(q.validUntil.slice(0, 10)) })}
      </p>
      <div className="rounded-lg border bg-white p-4">
        <ul className="divide-y">
          {pre.map((l, i) => (
            <li key={`${l.kind}-${i}`} className={row}>
              <span>
                {l.kind === "option" && l.name ? l.name[lang] : t(`pubq.line.${l.kind}`)}
                {l.quantity > 1 ? <span className="text-muted-foreground"> × {l.quantity}</span> : null}
                {l.note ? <span className="block text-xs text-muted-foreground">{l.note}</span> : null}
              </span>
              <span className="tabular-nums">{money2(l.amount, lang)}</span>
            </li>
          ))}
          {q.insuranceWaived && (
            <li className={row}>
              <span className="text-muted-foreground">{t("pubq.insuranceWaived")}</span>
            </li>
          )}
          <li className={`${row} font-medium`}>
            <span>{t("pubq.subtotal")}</span>
            <span className="tabular-nums">{money2(q.subtotal, lang)}</span>
          </li>
          {taxes.map((l) => (
            <li key={l.kind} className={row}>
              <span>{t(`pubq.line.${l.kind}`)}</span>
              <span className="tabular-nums">{money2(l.amount, lang)}</span>
            </li>
          ))}
          <li className={`${row} text-base font-bold text-navy`}>
            <span>{t("pubq.total")}</span>
            <span className="tabular-nums">{money2(q.total, lang)}</span>
          </li>
          <li className={row}>
            <span>{t("pubq.deposit")}</span>
            <span className="tabular-nums">{money2(q.deposit, lang)}</span>
          </li>
          <li className={row}>
            <span>
              {t("pubq.balance")}
              {q.balanceDueAt ? <span className="block text-xs text-muted-foreground">{t("pubq.balanceDue", { date: formatDate(q.balanceDueAt.slice(0, 10)) })}</span> : null}
            </span>
            <span className="tabular-nums">{money2(q.balance, lang)}</span>
          </li>
        </ul>
        <p className="mt-3 border-t pt-3 text-xs leading-relaxed text-muted-foreground">{disclaimer}</p>
      </div>
      <EmailQuote quote={q} lang={lang} email={email} onEmail={onEmail} />
    </div>
  );
}

function EmailQuote({ quote, lang, email, onEmail }: { quote: PublicQuote; lang: "fr" | "en"; email: string; onEmail: (v: string) => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "sending" | "ok" | "invalid" | "rate" | "error" | "captcha">("idle");
  const cfg = usePublicConfig();
  const [tsToken, setTsToken] = useState<string | null>(null);
  const tsRef = useRef<TurnstileHandle>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setState("invalid");
    if (cfg.enabled && !tsToken) return setState("captcha");
    setState("sending");
    try {
      await publicApi.emailQuote(quote.number, { token: quote.token, email: email.trim(), language: lang }, tsToken);
      setState("ok");
    } catch (err) {
      setState(err instanceof PublicApiError ? (err.status === 429 ? "rate" : err.code === "captcha_required" || err.code === "captcha_failed" ? "captcha" : "error") : "error");
    } finally {
      // Turnstile tokens are single-use.
      setTsToken(null);
      tsRef.current?.reset();
    }
  }

  return (
    <form onSubmit={send} noValidate className="space-y-2 rounded-lg bg-[#EEF6FC] p-4">
      <label htmlFor="pq-email" className="block text-sm font-medium text-navy">
        {t("pubq.emailTitle")}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id="pq-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder={t("pubq.emailLabel")}
          className="h-11 min-w-0 bg-white text-base sm:flex-1"
          value={email}
          onChange={(e) => {
            onEmail(e.target.value);
            setState("idle");
          }}
        />
        <Button type="submit" variant="outline" className="h-11 w-full sm:w-auto" disabled={state === "sending"}>
          {state === "sending" ? <Loader2 className="animate-spin" /> : <Mail />}
          {state === "sending" ? t("pubq.emailSending") : t("pubq.emailSend")}
        </Button>
      </div>
      <Turnstile ref={tsRef} lang={lang} onToken={(tok) => { setTsToken(tok); setState((s) => (s === "captcha" ? "idle" : s)); }} onExpire={() => setTsToken(null)} onError={() => setTsToken(null)} />
      {state === "captcha" && <p role="alert" className="text-sm font-medium text-red-700">{t("pub.form.server.captcha_required")}</p>}
      {state === "ok" && <p role="status" className="text-sm font-medium text-emerald-800">{t("pubq.emailOk")}</p>}
      {state === "invalid" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailInvalid")}</p>}
      {state === "rate" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailRate")}</p>}
      {state === "error" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailError")}</p>}
    </form>
  );
}
