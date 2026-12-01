import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Mail, PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate } from "@/lib/format";
import "./i18n.quote";
import { PublicApiError, publicApi, type PublicQuote, type PublicQuoteResponse } from "./api";

export const POSTAL_RE = /^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/;

export function money2(n: number, lang: string): string {
  return new Intl.NumberFormat(lang === "en" ? "en-CA" : "fr-CA", { style: "currency", currency: "CAD" }).format(n);
}

export interface QuoteInputs {
  postalCode: string;
  address: string;
  ownInsurance: boolean;
}

interface Props {
  inputs: QuoteInputs;
  onInputs: (v: QuoteInputs) => void;
  loading: boolean;
  error: unknown;
  result: PublicQuoteResponse | undefined;
}

export default function QuotePanel({ inputs, onInputs, loading, error, result }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const postalOk = POSTAL_RE.test(inputs.postalCode.trim());
  const [touched, setTouched] = useState(false);
  const serverBad = error instanceof PublicApiError && error.code === "bad_postal_code";
  const badPostal = (touched && inputs.postalCode.trim() !== "" && !postalOk) || serverBad;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="pq-postal" className="block text-sm font-medium text-navy">
            {t("pubq.postal")} <span aria-hidden="true" className="text-red-700">*</span>
          </label>
          <Input
            id="pq-postal"
            className="h-11 bg-white text-base uppercase"
            autoComplete="postal-code"
            value={inputs.postalCode}
            maxLength={7}
            aria-invalid={badPostal ? true : undefined}
            aria-describedby={badPostal ? "pq-postal-err" : "pq-postal-hint"}
            onBlur={() => setTouched(true)}
            onChange={(e) => onInputs({ ...inputs, postalCode: e.target.value })}
          />
          {badPostal ? (
            <p id="pq-postal-err" className="text-sm font-medium text-red-700">
              {t("pubq.badPostal")}
            </p>
          ) : (
            <p id="pq-postal-hint" className="text-xs text-muted-foreground">
              {t("pubq.postalHint")}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="pq-address" className="block text-sm font-medium text-navy">
            {t("pubq.address")}
          </label>
          <Input id="pq-address" className="h-11 bg-white text-base" autoComplete="street-address" value={inputs.address} onChange={(e) => onInputs({ ...inputs, address: e.target.value })} />
        </div>
        <label className="flex cursor-pointer items-center gap-3 text-sm sm:col-span-2">
          <Checkbox checked={inputs.ownInsurance} onCheckedChange={(c) => onInputs({ ...inputs, ownInsurance: c === true })} className="size-5" />
          {t("pubq.ownInsurance")}
        </label>
      </div>

      <div aria-live="polite" aria-busy={loading}>
        {!postalOk ? (
          <p className="text-sm text-muted-foreground">{t("pubq.needPostal")}</p>
        ) : loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t("pubq.loading")}
          </p>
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
          <QuoteBreakdown quote={result.quote} disclaimer={result.disclaimer} lang={lang} />
        ) : null}
      </div>
    </div>
  );
}

function QuoteBreakdown({ quote: q, disclaimer, lang }: { quote: PublicQuote; disclaimer: string; lang: "fr" | "en" }) {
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
                {t(`pubq.line.${l.kind}`)}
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
      <EmailQuote quote={q} lang={lang} />
    </div>
  );
}

function EmailQuote({ quote, lang }: { quote: PublicQuote; lang: "fr" | "en" }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "ok" | "invalid" | "rate" | "error">("idle");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setState("invalid");
    setState("sending");
    try {
      await publicApi.emailQuote(quote.number, { token: quote.token, email: email.trim(), language: lang });
      setState("ok");
    } catch (err) {
      setState(err instanceof PublicApiError && err.status === 429 ? "rate" : "error");
    }
  }

  return (
    <form onSubmit={send} noValidate className="space-y-2 rounded-lg bg-[#EEF6FC] p-4">
      <label htmlFor="pq-email" className="block text-sm font-medium text-navy">
        {t("pubq.emailTitle")}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="pq-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder={t("pubq.emailLabel")}
          className="h-11 min-w-0 flex-1 bg-white text-base"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setState("idle");
          }}
        />
        <Button type="submit" variant="outline" className="h-11" disabled={state === "sending"}>
          {state === "sending" ? <Loader2 className="animate-spin" /> : <Mail />}
          {state === "sending" ? t("pubq.emailSending") : t("pubq.emailSend")}
        </Button>
      </div>
      {state === "ok" && <p role="status" className="text-sm font-medium text-emerald-800">{t("pubq.emailOk")}</p>}
      {state === "invalid" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailInvalid")}</p>}
      {state === "rate" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailRate")}</p>}
      {state === "error" && <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.emailError")}</p>}
    </form>
  );
}
