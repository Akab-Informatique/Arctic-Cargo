import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatDateTime, todayKey } from "@/lib/format";
import { addMonthsKey, diffDays, startOfMonthKey } from "@/features/calendar/lib";
import "./i18n";
import "./i18n.quote";
import { PublicApiError, publicApi, type BookingResponse, type DayState } from "./api";
import { Turnstile, usePublicConfig, type TurnstileHandle } from "./Turnstile";
import { isPastKey, lastDayOfMonthKey, useMediaQuery, validKey } from "./lib";
import PublicLayout from "./PublicLayout";
import BookingCalendar from "./BookingCalendar";
import { ModelCards } from "./ModelCards";
import { PlugNote } from "./PlugNote";
import ResultCard from "./ResultCard";
import BookingForm from "./BookingForm";
import { accountApi, type AccountPrefill } from "@/features/account/api";
import "@/features/account/i18n";
import QuotePanel, { money2, EMPTY_INPUTS, quoteReady, type QuoteInputs } from "./QuotePanel";

function useDocMeta(title: string, description: string) {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = title;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !meta;
    const prevDesc = meta?.content ?? "";
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.appendChild(meta);
    }
    meta.content = description;
    return () => {
      document.title = prevTitle;
      if (created) meta?.remove();
      else if (meta) meta.content = prevDesc;
    };
  }, [title, description]);
}

export default function PublicBookingPage({ lang }: { lang: "fr" | "en" }) {
  const { t, i18n } = useTranslation();
  useLayoutEffect(() => {
    if (i18n.language !== lang) void i18n.changeLanguage(lang);
  }, [lang, i18n]);
  useDocMeta(t("pub.metaTitle"), t("pub.metaDesc"));

  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const embed = params.get("embed") === "1";
  const today = todayKey();

  let start = validKey(params.get("start"));
  let end = validKey(params.get("end"));
  if (!start || isPastKey(start)) start = null;
  if (!start) end = null;
  else if (!end || end < start) end = start;
  const modelParam = params.get("model");

  const [awaitingEnd, setAwaitingEnd] = useState(false);
  const [monthStart, setMonthStart] = useState(() => startOfMonthKey(start ?? today));
  const [stage, setStage] = useState<"select" | "form" | "done">("select");
  const [done, setDone] = useState<BookingResponse | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [qin, setQin] = useState<QuoteInputs>(EMPTY_INPUTS);
  const [emailKnown, setEmailKnown] = useState(false);
  // Signed-in customer: details prefilled (and "Recommander" re-opens a previous rental with new dates).
  const meQ = useQuery({ queryKey: ["acct", "me"], queryFn: accountApi.me, retry: false, staleTime: 60_000, enabled: !embed });
  const account = meQ.data ?? null;
  const prefilled = useRef(false);
  const reorderId = params.get("reorder");
  const [reorderBanner, setReorderBanner] = useState(false);
  // Yearly reminder email link (?renew=<signed token>): resolved on the server, no sign-in needed, no personal data in the URL.
  const renewToken = params.get("renew");
  const [renewState, setRenewState] = useState<"" | "ok" | "bad">("");
  const renewQ = useQuery({ queryKey: ["acct", "renew", renewToken], queryFn: () => accountApi.renew(renewToken!), enabled: !!renewToken && !embed, retry: false, staleTime: Infinity, gcTime: Infinity });
  useEffect(() => {
    const d = renewQ.data;
    if (renewQ.isError) setRenewState("bad");
    if (!d) return;
    setQin((q) => ({ ...q, ...(d.prefill as unknown as Partial<QuoteInputs>), options: d.options }));
    setRenewState("ok");
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (d.modelId) n.set("model", d.modelId);
      if (d.startDate >= todayKey()) { n.set("start", d.startDate); n.set("end", d.endDate >= d.startDate ? d.endDate : d.startDate); }
      return n;
    }, { replace: true });
    setMonthStart(startOfMonthKey(d.startDate >= todayKey() ? d.startDate : todayKey()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renewQ.data, renewQ.isError]);
  const fromPrefill = (a: { email: string }, pf: AccountPrefill | null | undefined): Partial<QuoteInputs> => ({ ...(pf ?? {}), email: a.email });
  useEffect(() => {
    if (!account || prefilled.current) return;
    prefilled.current = true;
    setQin((q) => (q.firstName || q.lastName || q.street ? { ...q, email: q.email || account.email } : { ...q, ...fromPrefill(account, account.prefill) }));
  }, [account]);
  const reorderQ = useQuery({ queryKey: ["acct", "reorder", reorderId], queryFn: () => accountApi.reorder(reorderId!), enabled: !!account && !!reorderId, retry: false, staleTime: Infinity });
  useEffect(() => {
    const d = reorderQ.data;
    if (!d || !account) return;
    setQin((q) => ({ ...q, ...fromPrefill(account, d.prefill), options: d.options }));
    setReorderBanner(true);
    setParams((prev) => { const n = new URLSearchParams(prev); if (d.modelId) n.set("model", d.modelId); n.delete("reorder"); return n; }, { replace: true });
  }, [reorderQ.data, account, setParams]);
  // Debounced copy of every typed field: the quote is only requested once the person stops typing.
  const [deb, setDeb] = useState<QuoteInputs>(EMPTY_INPUTS);
  useEffect(() => {
    const id = setTimeout(() => setDeb(qin), 600);
    return () => clearTimeout(id);
  }, [qin]);
  const [announce, setAnnounce] = useState("");
  const topRef = useRef<HTMLDivElement>(null);
  const desktop = useMediaQuery("(min-width: 1024px)");
  const monthCount = desktop ? 2 : 1;

  const update = useCallback(
    (patch: { start?: string | null; end?: string | null; model?: string | null }) => {
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          for (const [k, val] of Object.entries(patch)) {
            if (val) n.set(k, val);
            else n.delete(k);
          }
          return n;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const modelsQ = useQuery({ queryKey: ["pub", "models"], queryFn: publicApi.models, staleTime: 5 * 60_000 });
  const models = modelsQ.data ?? [];
  const modelId = models.find((m) => m.id === modelParam)?.id ?? models[0]?.id ?? null;
  const model = models.find((m) => m.id === modelId) ?? null;

  // Fetch the visible months plus the following one (prefetch), at most 3 months <= 100 days.
  const dailyStart = monthStart < today ? today : monthStart;
  const dailyEnd = lastDayOfMonthKey(addMonthsKey(monthStart, monthCount));
  const dailyQ = useQuery({
    queryKey: ["pub", "daily", dailyStart, dailyEnd],
    queryFn: () => publicApi.daily(dailyStart, dailyEnd),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  const states = useMemo(() => {
    const m = new Map<string, DayState>();
    if (modelId) for (const d of dailyQ.data?.days ?? []) if (d.models[modelId]) m.set(d.date, d.models[modelId]);
    return m;
  }, [dailyQ.data, modelId]);

  const availQ = useQuery({
    queryKey: ["pub", "availability", start, end],
    queryFn: () => publicApi.availability(start!, end!),
    enabled: !!start && !!end && stage !== "done",
    staleTime: 30_000,
  });

  // Cloudflare Turnstile: one token unlocks the first quote, then a short-lived cookie covers the re-quotes.
  const cfg = usePublicConfig();
  const [verified, setVerified] = useState(false);
  const [tsToken, setTsToken] = useState<string | null>(null);
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const [captchaEpoch, setCaptchaEpoch] = useState(0);
  const tsTokenRef = useRef<string | null>(null);
  tsTokenRef.current = tsToken;
  const tsRef = useRef<TurnstileHandle>(null);
  const showCaptcha = cfg.enabled && !verified;
  const captchaGate = !cfg.loading && (!cfg.enabled || verified || !!tsToken);

  const debReady = quoteReady(deb) && quoteReady(qin);
  const modelAvailable = !!availQ.data?.models.find((m) => m.modelId === modelId)?.available;
  const quoteQ = useQuery({
    queryKey: ["pub", "quote", modelId, start, end, deb.postalCode.trim().toUpperCase().replace(/[ -]/g, ""), deb.street.trim(), deb.city.trim(), deb.province, deb.country, deb.firstName.trim(), deb.lastName.trim(), deb.phone.trim(), deb.company.trim(), qin.ownInsurance, JSON.stringify(deb.options), lang, captchaEpoch],
    queryFn: () =>
      publicApi.quote({
        modelId: modelId!,
        startDate: start!,
        endDate: end!,
        firstName: deb.firstName.trim(),
        lastName: deb.lastName.trim(),
        phone: deb.phone.trim(),
        company: deb.company.trim(),
        postalCode: deb.postalCode.trim().toUpperCase(),
        street: deb.street.trim(),
        city: deb.city.trim(),
        province: deb.province,
        country: deb.country,
        hasOwnInsurance: qin.ownInsurance,
        options: deb.options,
        language: lang,
      }, tsTokenRef.current),
    enabled: !!start && !!end && !!modelId && debReady && modelAvailable && stage !== "done" && captchaGate,
    staleTime: 60_000,
    retry: false,
  });

  const captchaErr = quoteQ.error instanceof PublicApiError && (quoteQ.error.code === "captcha_required" || quoteQ.error.code === "captcha_failed");
  useEffect(() => {
    if (quoteQ.isSuccess && cfg.enabled) {
      setVerified(true);
      setTsToken(null);
      setCaptchaFailed(false);
    }
  }, [quoteQ.isSuccess, quoteQ.data, cfg.enabled]);
  useEffect(() => {
    if (!captchaErr) return;
    setVerified(false);
    setTsToken(null);
    setCaptchaFailed(true);
    setCaptchaEpoch((n) => n + 1);
    tsRef.current?.reset();
  }, [captchaErr, quoteQ.errorUpdatedAt]);

  const captchaNode = showCaptcha ? (
    <div className="space-y-2" role="group" aria-label={t("pubq.captchaTitle")}>
      {captchaFailed ? (
        <p role="alert" className="text-sm font-medium text-red-700">{t("pubq.captchaRetry")}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("pubq.captchaNeeded")}</p>
      )}
      <Turnstile
        ref={tsRef}
        lang={lang}
        onToken={(tok) => { setTsToken(tok); setCaptchaFailed(false); }}
        onExpire={() => setTsToken(null)}
        onError={() => setTsToken(null)}
      />
    </div>
  ) : null;

  function pick(day: string) {
    if (!start || !awaitingEnd) {
      update({ start: day, end: day });
      setAwaitingEnd(true);
      setAnnounce(t("pub.calendar.pickEnd", { start: formatDate(day) }));
    } else if (day < start) {
      update({ start: day, end: day });
    } else {
      update({ end: day });
      setAwaitingEnd(false);
    }
  }
  function setRange(s: string | null, e: string | null) {
    setAwaitingEnd(false);
    update({ start: s, end: e });
    if (s) setMonthStart(startOfMonthKey(s));
  }
  function reset() {
    setRange(null, null);
  }

  const selectionText = !start
    ? t("pub.calendar.none")
    : awaitingEnd
      ? t("pub.calendar.pickEnd", { start: formatDate(start) })
      : end && end !== start
        ? t("pub.calendar.range", { start: formatDate(start), end: formatDate(end), count: Math.max(1, diffDays(start, end)) })
        : t("pub.calendar.one", { start: formatDate(start) });

  useEffect(() => {
    if (!awaitingEnd && start) setAnnounce(selectionText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingEnd, start, end]);

  function toTop() {
    topRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  function refreshAvailability() {
    void qc.invalidateQueries({ queryKey: ["pub", "daily"] });
    void qc.invalidateQueries({ queryKey: ["pub", "availability"] });
  }

  function backToCalendar() {
    refreshAvailability();
    setStage("select");
    setTimeout(toTop, 30);
  }

  const days = availQ.data?.days ?? (start && end ? diffDays(start, end) + 1 : 0);

  let body;
  if (stage === "done" && done) {
    body = (
      <section aria-labelledby="pub-done-h" className="mx-auto max-w-2xl rounded-xl border bg-white p-6 text-center shadow-sm sm:p-10" role="status">
        <CircleCheck className="mx-auto size-14 text-emerald-600" aria-hidden="true" />
        <h2 id="pub-done-h" tabIndex={-1} className="mt-4 text-2xl font-semibold text-navy">
          {t("pub.done.title")}
        </h2>
        <p className="mt-2 text-muted-foreground">{done.outcome === "held" && done.holdHours ? t("pub.done.leadHeld", { hours: done.holdHours, email: done.request.email }) : done.priceHidden ? t("pub.done.leadRequestOnly", { email: done.request.email }) : t("pub.done.leadCallback", { email: done.request.email })}</p>
        <dl className="mx-auto mt-6 grid max-w-md gap-x-6 gap-y-3 rounded-lg bg-[#EEF6FC] p-5 text-left text-sm sm:grid-cols-[9rem_1fr]">
          <dt className="font-medium text-navy">{t("pub.done.reference")}</dt>
          <dd className="font-mono font-semibold">{done.reference}</dd>
          {done.quote?.number ? (
            <>
              <dt className="font-medium text-navy">{t("pubq.quoteRef")}</dt>
              <dd className="font-mono font-semibold">{done.quote.number}</dd>
            </>
          ) : null}
          <dt className="font-medium text-navy">{t("pub.form.model")}</dt>
          <dd>{done.request.modelName}</dd>
          <dt className="font-medium text-navy">{t("pub.form.dates")}</dt>
          <dd>
            {done.request.startDate === done.request.endDate
              ? formatDate(done.request.startDate)
              : `${formatDate(done.request.startDate)} → ${formatDate(done.request.endDate)}`}{" "}
            ({t("pub.result.length", { count: done.request.days })})
          </dd>
          <dt className="font-medium text-navy">{t("pub.form.contact")}</dt>
          <dd>
            {done.request.contactName}{done.request.company ? ` · ${done.request.company}` : ""}
            <br />
            {done.request.email}
          </dd>
        </dl>
        {done.payment?.transfer ? (
          <div className="mx-auto mt-6 max-w-md rounded-lg border-2 border-primary/60 bg-white p-5 text-left text-sm" role="region" aria-label={t("acct.bookpay.doneTitle")}>
            <h3 className="text-base font-semibold text-navy">{t("acct.bookpay.doneTitle")}</h3>
            <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[9rem_1fr]">
              <dt className="font-medium text-navy">{t("acct.bookpay.deposit")}</dt>
              <dd className="font-semibold tabular-nums">{money2(done.payment.transfer.deposit, lang)}</dd>
              <dt className="font-medium text-navy">{t("acct.bookpay.total")}</dt>
              <dd className="tabular-nums">{money2(done.payment.transfer.total, lang)}</dd>
              {done.payment.transfer.dueAt ? (<><dt className="font-medium text-navy">{t("acct.bookpay.due")}</dt><dd>{formatDateTime(done.payment.transfer.dueAt)}</dd></>) : null}
              {done.payment.transfer.balanceDueAt ? (<><dt className="font-medium text-navy">{t("acct.bookpay.balance")}</dt><dd>{money2(done.payment.transfer.balance, lang)} · {formatDateTime(done.payment.transfer.balanceDueAt)}</dd></>) : null}
            </dl>
            <div className="mt-3 rounded-md bg-[#EEF6FC] p-3">
              {done.payment.transfer.bankConfigured
                ? (<><p className="mb-1 font-medium text-navy">{t("acct.bookpay.bank")}</p><p className="whitespace-pre-line break-words">{done.payment.transfer.bankDetails}</p></>)
                : <p>{t("acct.bookpay.bankSoon")}</p>}
            </div>
            <p className="mt-3 text-muted-foreground">{t("acct.bookpay.refNote", { ref: done.reference })}</p>
            <p className="mt-1 text-muted-foreground">{t("acct.bookpay.emailed")}</p>
          </div>
        ) : null}
        {done.accountLinkSent ? (
          <p className="mx-auto mt-5 max-w-md rounded-lg bg-[#EEF6FC] p-4 text-sm text-navy" role="status">
            {t("acct.book.linkSent", { email: done.request.email })}
          </p>
        ) : null}
        <p className="mt-5 text-sm text-muted-foreground">{t("pub.done.note")}</p>
        <Button
          type="button"
          className="mt-6 h-11 px-8"
          onClick={() => {
            setDone(null);
            setStage("select");
            setFormKey((k) => k + 1);
            setRange(null, null);
            refreshAvailability();
          }}
        >
          {t("pub.done.again")}
        </Button>
      </section>
    );
  } else {
    body = (
      <>
        <div className={stage === "form" ? "hidden" : "space-y-12"}>
          {renewState === "ok" && <p role="status" className="rounded-lg border-l-4 border-navy bg-[#EEF6FC] p-4 text-sm font-medium text-navy">{t("acct.book.renewBanner")}</p>}
          {renewState === "bad" && <p role="status" className="rounded-lg border-l-4 border-amber-500 bg-amber-50 p-4 text-sm font-medium text-amber-900">{t("acct.book.renewBad")}</p>}
          {reorderBanner && <p role="status" className="rounded-lg border-l-4 border-navy bg-[#EEF6FC] p-4 text-sm font-medium text-navy">{t("acct.book.reorderBanner")}</p>}
          <section aria-labelledby="pub-models-h">
            <h2 id="pub-models-h" className="mb-4 text-xl font-semibold text-navy">
              {t("pub.stepModel")}
            </h2>
            {modelsQ.isPending ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-72 w-full" />
                ))}
              </div>
            ) : modelsQ.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                {t("pub.modelsError")}
                <Button type="button" size="sm" variant="outline" onClick={() => void modelsQ.refetch()}>
                  {t("pub.retry")}
                </Button>
              </div>
            ) : models.length === 0 ? (
              <p className="text-muted-foreground">{t("pub.modelsEmpty")}</p>
            ) : (
              <ModelCards models={models} value={modelId} onChange={(id) => update({ model: id })} />
            )}
            {models.length > 0 && <div className="mt-4"><PlugNote /></div>}
          </section>

          <section aria-labelledby="pub-dates-h">
            <h2 id="pub-dates-h" className="mb-1 text-xl font-semibold text-navy">
              {t("pub.stepDates")}
            </h2>
            {model && <p className="mb-4 text-sm text-muted-foreground">{t("pub.calendar.forModel", { model: model.name })}</p>}
            <div className="rounded-xl border bg-white p-4 shadow-sm sm:p-6">
              <BookingCalendar
                monthStart={monthStart}
                monthCount={monthCount}
                onMonthChange={setMonthStart}
                states={states}
                loading={dailyQ.isFetching}
                error={dailyQ.isError}
                onRetry={() => void dailyQ.refetch()}
                start={start}
                end={end}
                awaitingEnd={awaitingEnd}
                onPick={pick}
              />
              <div className="mt-6 flex flex-col gap-4 border-t pt-5 lg:flex-row lg:items-end lg:justify-between">
                <p className="text-sm font-medium text-navy" aria-hidden="true">
                  {selectionText}
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="pub-start" className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t("pub.calendar.startInput")}
                    </label>
                    <Input
                      id="pub-start"
                      type="date"
                      min={today}
                      value={start ?? ""}
                      className="h-11 w-44 bg-white"
                      onChange={(e) => {
                        const k = validKey(e.target.value);
                        if (!k) return setRange(null, null);
                        setRange(k, end && end >= k ? end : k);
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-end" className="mb-1 block text-xs font-medium text-muted-foreground">
                      {t("pub.calendar.endInput")}
                    </label>
                    <Input
                      id="pub-end"
                      type="date"
                      min={start ?? today}
                      value={end ?? ""}
                      disabled={!start}
                      className="h-11 w-44 bg-white"
                      onChange={(e) => {
                        const k = validKey(e.target.value);
                        if (k && start) setRange(start, k < start ? start : k);
                      }}
                    />
                  </div>
                  <Button type="button" variant="outline" className="h-11" onClick={reset} disabled={!start}>
                    <RotateCcw /> {t("pub.calendar.reset")}
                  </Button>
                </div>
              </div>
              <p className="sr-only" role="status" aria-live="polite">
                {announce}
              </p>
            </div>
          </section>

          {start && end && modelId && (
            <ResultCard
              models={models}
              modelId={modelId}
              start={start}
              end={end}
              loading={!availQ.isError && !(availQ.data && availQ.data.start === start && availQ.data.end === end)}
              error={availQ.isError}
              data={availQ.data && availQ.data.start === start && availQ.data.end === end ? availQ.data : undefined}
              onRetry={() => void availQ.refetch()}
              onBook={() => {
                setEmailKnown(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(qin.email.trim()));
                setStage("form");
                setTimeout(toTop, 30);
              }}
            >
              <QuotePanel priceHidden={!!model?.priceHidden} inputs={qin} onInputs={setQin} loading={quoteQ.isFetching} error={captchaErr ? null : quoteQ.error} result={captchaErr ? undefined : quoteQ.data} captcha={captchaNode} />
            </ResultCard>
          )}
        </div>
        {model && start && end && (
          <div className={stage === "form" ? "mx-auto max-w-3xl" : "hidden"}>
            <BookingForm
              key={formKey}
              model={model}
              inputs={qin}
              onInputs={setQin}
              quoteResult={quoteQ.data}
              start={start}
              end={end}
              days={days}
              onBack={backToCalendar}
              account={account ? { email: account.email } : null}
              emailKnown={emailKnown}
              onDone={(r) => {
                setDone(r);
                setStage("done");
                setTimeout(() => {
                  toTop();
                  document.getElementById("pub-done-h")?.focus();
                }, 50);
              }}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <PublicLayout embed={embed}>
      <div ref={topRef} className="scroll-mt-4" />
      <div className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <section className={embed ? "py-5" : "py-8 sm:py-14"}>
          <h1 className="shard-bar pb-1 text-3xl font-semibold normal-case tracking-normal text-navy sm:text-4xl">{t("pub.heroTitle")}</h1>
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-[#3d4d5c] sm:text-lg">{t("pub.heroSub")}</p>
        </section>
        {body}
      </div>
    </PublicLayout>
  );
}
