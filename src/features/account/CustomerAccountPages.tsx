import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, CircleCheck, FileText, Loader2, LogOut, MapPin, RotateCcw, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import PublicLayout from "@/features/public/PublicLayout";
import { Turnstile, usePublicConfig, type TurnstileHandle } from "@/features/public/Turnstile";
import "@/features/public/i18n";
import "./i18n";
import { MarketingConsentBox } from "./MarketingConsent";
import { AccountApiError, accountApi, type AccountRental, type AccountRequest } from "./api";

const PATHS = { fr: { home: "/compte", book: "/reserver", signin: "/compte/connexion" }, en: { home: "/my-account", book: "/book", signin: "/my-account/signin" } } as const;
const LANG_PATHS = { fr: "/compte", en: "/my-account" };

function useLang(lang: "fr" | "en", title: string) {
  const { i18n } = useTranslation();
  useEffect(() => { if (i18n.language !== lang) void i18n.changeLanguage(lang); }, [lang, i18n]);
  useEffect(() => { const p = document.title; document.title = title; return () => { document.title = p; }; }, [title]);
}

const shell = "mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12";
const card = "rounded-xl border bg-white p-5 shadow-sm sm:p-6";

/** Email form: asks for a sign-in link (the same call creates the account on first use). */
function RequestLink({ lang }: { lang: "fr" | "en" }) {
  const { t } = useTranslation();
  const cfg = usePublicConfig();
  const ts = useRef<TurnstileHandle>(null);
  const [email, setEmail] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "invalid" | "rate" | "captcha" | "error">("idle");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setState("invalid");
    if (cfg.enabled && !token) return setState("captcha");
    setState("sending");
    try {
      await accountApi.loginLink(email.trim(), lang, token);
      setState("sent");
    } catch (err) {
      const code = err instanceof AccountApiError ? err.code : "";
      setState(code === "rate_limited" ? "rate" : code.startsWith("captcha") ? "captcha" : "error");
    } finally {
      setToken(null);
      ts.current?.reset();
    }
  }
  if (state === "sent") {
    return (
      <div className={cn(card, "text-center")} role="status">
        <CircleCheck className="mx-auto size-12 text-emerald-600" aria-hidden="true" />
        <h2 className="mt-3 text-xl font-semibold text-navy">{t("acct.sentTitle")}</h2>
        <p className="mt-2 text-muted-foreground">{t("acct.sentBody")}</p>
        <Button type="button" variant="link" className="mt-3 text-navy" onClick={() => setState("idle")}>{t("acct.sentAgain")}</Button>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className={cn(card, "space-y-4")}>
      <h2 className="text-xl font-semibold text-navy">{t("acct.loginTitle")}</h2>
      <p className="text-sm text-muted-foreground">{t("acct.loginIntro")}</p>
      <div className="space-y-1.5">
        <label htmlFor="acct-email" className="block text-sm font-medium text-navy">{t("acct.email")}</label>
        <Input id="acct-email" type="email" inputMode="email" autoComplete="email" className="h-11 bg-white text-base" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={state === "invalid" || undefined} />
        {state === "invalid" && <p role="alert" className="text-sm font-medium text-red-700">{t("acct.emailInvalid")}</p>}
      </div>
      <Turnstile ref={ts} lang={lang} onToken={setToken} onExpire={() => setToken(null)} onError={() => setToken(null)} />
      {state === "captcha" && <p role="alert" className="text-sm font-medium text-red-700">{t("acct.captcha")}</p>}
      {state === "rate" && <p role="alert" className="text-sm font-medium text-red-700">{t("acct.rate")}</p>}
      {state === "error" && <p role="alert" className="text-sm font-medium text-red-700">{t("acct.error")}</p>}
      <Button type="submit" className="h-11 w-full sm:w-auto sm:px-8" disabled={state === "sending"}>
        {state === "sending" ? <Loader2 className="animate-spin" /> : null}
        {state === "sending" ? t("acct.sending") : t("acct.send")}
      </Button>
    </form>
  );
}

/** Landing page of the emailed link: a button confirms the token (POST), so a mail scanner opening the link cannot use it up. */
export function CustomerSignInPage({ lang }: { lang: "fr" | "en" }) {
  const { t } = useTranslation();
  useLang(lang, t("acct.metaTitle"));
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const token = sp.get("t") ?? "";
  const [state, setState] = useState<"idle" | "busy" | "bad">(token ? "idle" : "bad");
  async function go() {
    setState("busy");
    try {
      await accountApi.verify(token);
      qc.clear();
      nav(PATHS[lang].home, { replace: true });
    } catch {
      setState("bad");
    }
  }
  return (
    <PublicLayout embed={false} langPaths={{ fr: "/compte/connexion", en: "/my-account/signin" }}>
      <div className={shell}>
        {state === "bad" ? (
          <>
            <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">{t("acct.verifyBad")}</p>
            <RequestLink lang={lang} />
          </>
        ) : (
          <div className={cn(card, "space-y-4 text-center")}>
            <h1 className="text-2xl font-semibold text-navy">{t("acct.verifyTitle")}</h1>
            <p className="text-muted-foreground">{t("acct.verifyBody")}</p>
            <Button type="button" className="h-11 px-10" disabled={state === "busy"} onClick={() => void go()}>
              {state === "busy" ? <Loader2 className="animate-spin" /> : null}
              {state === "busy" ? t("acct.verifying") : t("acct.verifyButton")}
            </Button>
          </div>
        )}
      </div>
    </PublicLayout>
  );
}

const STATUS_TONE: Record<string, string> = {
  tentative: "bg-amber-100 text-amber-900", confirmed: "bg-emerald-100 text-emerald-900", delivered: "bg-sky-100 text-sky-900",
  picked_up: "bg-slate-100 text-slate-800", closed: "bg-slate-100 text-slate-800", cancelled: "bg-red-100 text-red-900",
};

function RentalCard({ r, lang }: { r: AccountRental; lang: "fr" | "en" }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [busy, setBusy] = useState<"" | "deposit" | "full">("");
  const [err, setErr] = useState(false);
  async function pay(type: "deposit" | "full") {
    setBusy(type);
    setErr(false);
    try {
      window.location.assign((await accountApi.pay(r.id, type)).url);
    } catch {
      setErr(true);
      setBusy("");
    }
  }
  const pdf = "inline-flex h-11 items-center gap-2 rounded-md border bg-white px-3 text-sm font-medium text-navy hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-navy";
  return (
    <article className={cn(card, "space-y-4")} aria-label={`${r.modelName} ${r.unit}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold text-navy">{r.modelName || t(`acct.kind.${r.unitKind}`)}</h3>
          <p className="text-sm text-muted-foreground">{t("acct.unit")} {r.unit}</p>
        </div>
        <span className={cn("rounded-full px-3 py-1 text-sm font-semibold", STATUS_TONE[r.status])}>{t(`acct.status.${r.status}`)}</span>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[7rem_1fr]">
        <dt className="font-medium text-navy">{t("acct.dates")}</dt>
        <dd>{formatDateTime(r.startAt)} → {formatDateTime(r.endAt)}</dd>
        {r.address ? (<><dt className="font-medium text-navy">{t("acct.address")}</dt><dd className="flex items-start gap-1.5"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{r.address}</dd></>) : null}
        <dt className="font-medium text-navy">{t("acct.total")}</dt>
        <dd className="tabular-nums">{formatMoney(r.total)}</dd>
        <dt className="font-medium text-navy">{t("acct.paid")}</dt>
        <dd className="tabular-nums">{formatMoney(r.amountPaid)}</dd>
        <dt className="font-medium text-navy">{t("acct.balance")}</dt>
        <dd className="font-semibold tabular-nums">{formatMoney(r.balanceDue)}</dd>
      </dl>
      {r.awaitingTransfer ? <p className="rounded-md bg-[#EEF6FC] p-3 text-sm text-navy">{t("acct.awaitingTransfer")}</p> : null}
      <div className="flex flex-wrap gap-2">
        {r.documents.quote ? <a className={pdf} href={accountApi.quotePdfUrl(r.id)}><FileText className="size-4" aria-hidden="true" />{t("acct.quotePdf")}</a> : null}
        {r.documents.contract ? <a className={pdf} href={accountApi.contractPdfUrl(r.id)}><FileText className="size-4" aria-hidden="true" />{t("acct.contractPdf")}</a> : null}
      </div>
      {r.canPay.online ? (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {r.canPay.deposit ? (
            <Button type="button" className="h-11" disabled={!!busy} onClick={() => void pay("deposit")}>
              {busy === "deposit" ? <Loader2 className="animate-spin" /> : <CreditCard />}{t("acct.payDeposit")}
            </Button>
          ) : null}
          <Button type="button" variant={r.canPay.deposit ? "outline" : "default"} className="h-11" disabled={!!busy} onClick={() => void pay("full")}>
            {busy === "full" ? <Loader2 className="animate-spin" /> : <CreditCard />}{t("acct.payBalance")} · {formatMoney(r.balanceDue)}
          </Button>
        </div>
      ) : null}
      {err ? <p role="alert" className="text-sm font-medium text-red-700">{t("acct.payError")}</p> : null}
      <div className="border-t pt-4">
        <Button type="button" variant="outline" className="h-11" onClick={() => nav(`${PATHS[lang].book}?reorder=${r.id}`)}>
          <RotateCcw />{t("acct.reorder")}
        </Button>
        <p className="mt-1.5 text-xs text-muted-foreground">{t("acct.reorderHint")}</p>
      </div>
    </article>
  );
}

function RequestCard({ r }: { r: AccountRequest }) {
  const { t } = useTranslation();
  return (
    <article className={cn(card, "space-y-2")}>
      <p className="font-semibold text-navy">{formatDate(r.startDate)}{r.endDate !== r.startDate ? ` → ${formatDate(r.endDate)}` : ""}</p>
      {r.address ? <p className="text-sm">{r.address}</p> : null}
      <p className="text-sm text-muted-foreground">{t("acct.pendingNote", { ref: r.reference })}</p>
      {r.hasQuote ? <a className="inline-flex h-11 items-center gap-2 rounded-md border bg-white px-3 text-sm font-medium text-navy hover:bg-muted" href={accountApi.requestQuotePdfUrl(r.id)}><FileText className="size-4" aria-hidden="true" />{t("acct.quotePdf")}</a> : null}
    </article>
  );
}

/** Marketing emails: the customer ticks or withdraws his consent here; unticking takes effect at once (the address is suppressed). */
function MarketingPreference({ initial }: { initial: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [checked, setChecked] = useState(initial);
  const [msg, setMsg] = useState<"" | "saved" | "error">("");
  async function change(v: boolean) {
    const prev = checked;
    setChecked(v);
    setMsg("");
    try {
      const r = await accountApi.setMarketing(v);
      setChecked(r.marketingConsent);
      setMsg("saved");
      void qc.invalidateQueries({ queryKey: ["acct", "me"] });
    } catch {
      setChecked(prev);
      setMsg("error");
    }
  }
  return (
    <section className="space-y-2" aria-labelledby="acct-mkt-h">
      <h2 id="acct-mkt-h" className="text-lg font-semibold text-navy">{t("acct.marketing.title")}</h2>
      <MarketingConsentBox id="acct-marketing" checked={checked} onChange={(v) => void change(v)} />
      <p role="status" aria-live="polite" className={cn("text-sm", msg === "error" ? "font-medium text-red-700" : "text-emerald-700")}>{msg === "saved" ? t("acct.marketing.saved") : msg === "error" ? t("acct.marketing.error") : ""}</p>
    </section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-navy">{title}</h2>
      {children}
    </section>
  );
}

/** `/compte` (FR) and `/my-account` (EN): sign-in form when signed out, the customer's rentals when signed in. */
export function CustomerAccountPage({ lang }: { lang: "fr" | "en" }) {
  const { t } = useTranslation();
  useLang(lang, t("acct.metaTitle"));
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["acct", "me"], queryFn: accountApi.me, retry: false, staleTime: 60_000 });
  const signedOut = me.error instanceof AccountApiError && me.error.status === 401;
  const list = useQuery({ queryKey: ["acct", "rentals"], queryFn: accountApi.rentals, enabled: !!me.data });
  async function logout() {
    await accountApi.logout().catch(() => undefined);
    qc.clear();
    await me.refetch();
  }
  const rentals = list.data?.rentals ?? [];
  const current = rentals.filter((r) => r.phase === "upcoming" || r.phase === "current").sort((a, b) => a.startAt.localeCompare(b.startAt));
  const past = rentals.filter((r) => r.phase === "past");
  const cancelled = rentals.filter((r) => r.phase === "cancelled");
  const requests = list.data?.requests ?? [];

  return (
    <PublicLayout embed={false} langPaths={LANG_PATHS}>
      <div className={shell}>
        <h1 className="mb-6 text-2xl font-semibold text-navy sm:text-3xl">{t("acct.title")}</h1>
        {me.isPending ? (
          <div className="space-y-3" role="status"><span className="sr-only">{t("acct.loading")}</span><Skeleton className="h-32 w-full" /><Skeleton className="h-32 w-full" /></div>
        ) : signedOut || me.isError ? (
          <RequestLink lang={lang} />
        ) : (
          <div className="space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="min-w-0 break-all text-sm text-muted-foreground">{t("acct.signedInAs", { email: me.data!.email })}</p>
              <div className="flex flex-wrap gap-2">
                <Button asChild className="h-11"><Link to={PATHS[lang].book}><CalendarPlus />{t("acct.newBooking")}</Link></Button>
                <Button type="button" variant="outline" className="h-11" onClick={() => void logout()}><LogOut />{t("acct.logout")}</Button>
              </div>
            </div>
            {list.isPending ? (
              <div className="space-y-3" role="status"><span className="sr-only">{t("acct.loading")}</span><Skeleton className="h-40 w-full" /></div>
            ) : list.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                {t("acct.loadError")}<Button type="button" size="sm" variant="outline" onClick={() => void list.refetch()}>{t("acct.retry")}</Button>
              </div>
            ) : rentals.length === 0 && requests.length === 0 ? (
              <p className={cn(card, "text-muted-foreground")}>{t("acct.empty")}</p>
            ) : (
              <>
                {requests.length > 0 && <Section title={t("acct.pending")}>{requests.map((r) => <RequestCard key={r.id} r={r} />)}</Section>}
                {current.length > 0 && <Section title={t("acct.upcoming")}>{current.map((r) => <RentalCard key={r.id} r={r} lang={lang} />)}</Section>}
                {past.length > 0 && <Section title={t("acct.past")}>{past.map((r) => <RentalCard key={r.id} r={r} lang={lang} />)}</Section>}
                {cancelled.length > 0 && <Section title={t("acct.cancelled")}>{cancelled.map((r) => <RentalCard key={r.id} r={r} lang={lang} />)}</Section>}
                <p className="text-xs text-muted-foreground">{t("acct.noInvoice")}</p>
              </>
            )}
            <MarketingPreference key={String(me.data!.marketingConsent)} initial={me.data!.marketingConsent} />
          </div>
        )}
      </div>
    </PublicLayout>
  );
}
