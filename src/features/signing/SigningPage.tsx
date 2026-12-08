import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Download, FileSignature, Loader2, MailCheck, ShieldCheck } from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PublicLayout from "@/features/public/PublicLayout";
import "@/features/public/i18n";
import "./i18n";
import { signApi, SignApiError, type ContractBlock, type SignInfo } from "./api";

const COOLDOWN_S = 30;
const SCRIPT_FONT = '"Segoe Script","Brush Script MT","Snell Roundhand","Lucida Handwriting",cursive';

function useErrText() {
  const { t } = useTranslation();
  return useCallback((e: unknown): string => {
    if (e instanceof SignApiError) {
      if (e.code === "bad_code" && e.attemptsLeft !== undefined) return t("sign.errors.bad_code_left", { n: e.attemptsLeft });
      if (e.code === "network") return t("sign.errors.network");
      const key = `sign.errors.${e.code}`;
      const s = t(key);
      return s === key ? t("sign.errors.generic") : s;
    }
    return t("sign.errors.generic");
  }, [t]);
}

// ---------- contract rendering ----------
function ContractView({ info }: { info: SignInfo }) {
  const { t } = useTranslation();
  const { sections, blocks } = info.contract;
  const renderBlocks = (list: ContractBlock[]) => {
    const out: React.ReactNode[] = [];
    let items: string[] = [];
    const flush = (k: string) => {
      if (items.length) {
        out.push(<ul key={`ul-${k}`} className="ml-5 list-disc space-y-1 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>);
        items = [];
      }
    };
    list.forEach((b, i) => {
      if (b.kind === "li") { items.push(b.text); return; }
      flush(String(i));
      if (b.kind === "h1") out.push(<h2 key={i} className="mt-4 text-lg font-semibold text-navy">{b.text}</h2>);
      else if (b.kind === "h2") out.push(<h3 key={i} className="mt-3 text-base font-semibold text-navy">{b.text}</h3>);
      else if (b.kind === "quote") out.push(<blockquote key={i} className="border-l-4 border-primary bg-muted/50 px-3 py-2 text-sm italic">{b.text}</blockquote>);
      else if (b.kind === "rule") out.push(<hr key={i} className="my-3 border-border" />);
      else out.push(<p key={i} className="text-sm leading-relaxed">{b.text}</p>);
    });
    flush("end");
    return out;
  };
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={t("sign.contractRegion")}
      className="max-h-[28rem] overflow-y-auto rounded-md border bg-white p-4 outline-none focus-visible:ring-[3px] focus-visible:ring-primary sm:p-6"
    >
      <div className="flex flex-col gap-4">
        {sections.map((s, i) => (
          <section key={i} className="flex flex-col gap-2">
            <h3 className="text-base font-semibold text-navy">{s.title}</h3>
            <dl className="divide-y rounded-md border">
              {s.rows.map((r, j) => (
                <div key={j} className="grid gap-0.5 px-3 py-1.5 text-sm sm:grid-cols-[minmax(8rem,14rem)_1fr] sm:gap-3">
                  <dt className="text-muted-foreground">{r.k}</dt>
                  <dd className="break-words font-medium">{r.v}</dd>
                </div>
              ))}
            </dl>
            {s.note ? <p className="text-xs text-muted-foreground">{s.note}</p> : null}
          </section>
        ))}
        {renderBlocks(blocks)}
      </div>
    </div>
  );
}

// ---------- signature pad ----------
const PAD_W = 900;
const PAD_H = 300;

function SignaturePad({ onChange, label, hint, clearLabel }: { onChange: (png: string | null) => void; label: string; hint: string; clearLabel: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);

  const reset = useCallback(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAD_W, PAD_H);
    ctx.strokeStyle = "#0D1C2C";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);
  useEffect(() => { reset(); }, [reset]);

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * PAD_W, y: ((e.clientY - r.top) / r.height) * PAD_H };
  };
  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const p = pos(e);
    last.current = p;
    const ctx = ref.current?.getContext("2d");
    if (ctx) { ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, Math.PI * 2); ctx.fillStyle = "#0D1C2C"; ctx.fill(); }
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    setHasInk(true);
    onChange(ref.current?.toDataURL("image/png") ?? null);
  };
  const clear = () => { reset(); setHasInk(false); onChange(null); };

  return (
    <div className="flex flex-col gap-2">
      <canvas
        ref={ref}
        width={PAD_W}
        height={PAD_H}
        role="img"
        aria-label={label}
        className="aspect-[3/1] w-full cursor-crosshair rounded-md border-2 border-dashed border-input bg-white"
        style={{ touchAction: "none" }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{hint}</p>
        <Button type="button" variant="outline" size="sm" className="min-h-10 sm:min-h-0" onClick={clear} disabled={!hasInk}>{clearLabel}</Button>
      </div>
    </div>
  );
}

// ---------- identity (code) step ----------
function VerifyStep({ token, info, onVerified }: { token: string; info: SignInfo; onVerified: (proof: string) => void }) {
  const { t } = useTranslation();
  const errText = useErrText();
  const [sent, setSent] = useState(info.codeSent && !info.codeLocked);
  const [locked, setLocked] = useState(info.codeLocked);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [sendsLeft, setSendsLeft] = useState<number | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  const sendCode = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await signApi.sendCode(token);
      setSent(true);
      setCode("");
      setSendsLeft(r.sendsLeft);
      setCooldown(COOLDOWN_S);
    } catch (e) {
      if (e instanceof SignApiError && e.code === "code_too_soon") { setSent(true); setCooldown(COOLDOWN_S); }
      if (e instanceof SignApiError && e.code === "code_locked") setLocked(true);
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await signApi.verify(token, code);
      onVerified(r.proof);
    } catch (e) {
      if (e instanceof SignApiError && e.code === "code_locked") setLocked(true);
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:p-6" aria-labelledby="sign-verify-h">
      <h2 id="sign-verify-h" className="flex items-center gap-2 text-lg"><ShieldCheck className="size-5 text-navy" aria-hidden="true" />{t("sign.verify.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("sign.verify.intro", { email: info.emailHint })}</p>
      {!sent && !locked ? (
        <div><Button type="button" disabled={busy} onClick={() => void sendCode()}>{busy ? <Loader2 className="animate-spin" /> : <MailCheck />}{t("sign.verify.sendCode", { email: info.emailHint })}</Button></div>
      ) : null}
      {sent && !locked ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (code.length === 6 && !busy) void verify(); }}>
          <p className="text-sm">{t("sign.verify.sentTo", { email: info.emailHint })}</p>
          <div className="flex max-w-xs flex-col gap-1.5">
            <Label htmlFor="sign-code">{t("sign.verify.codeLabel")}</Label>
            <Input
              id="sign-code" value={code} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-12 text-center text-2xl tracking-[0.5em]" aria-describedby="sign-verify-err"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={busy || code.length !== 6}>{busy ? <Loader2 className="animate-spin" /> : null}{t("sign.verify.verifyBtn")}</Button>
            <Button type="button" variant="outline" disabled={busy || cooldown > 0} onClick={() => void sendCode()}>
              {cooldown > 0 ? t("sign.verify.resendIn", { s: cooldown }) : t("sign.verify.resend")}
            </Button>
          </div>
          {sendsLeft !== null ? <p className="text-xs text-muted-foreground">{t("sign.verify.sendsLeft", { n: sendsLeft })}</p> : null}
        </form>
      ) : null}
      <p id="sign-verify-err" role="alert" aria-live="assertive" className={cn("text-sm text-destructive", !err && !locked && "sr-only")}>
        {err ?? (locked ? t("sign.errors.code_locked") : "")}
      </p>
    </section>
  );
}

// ---------- signing form ----------
function SignForm({ token, info, proof, onDone, onProofLost }: {
  token: string; info: SignInfo; proof: string; onDone: (r: { signatureId: string; signedAt: string }) => void; onProofLost: () => void;
}) {
  const { t } = useTranslation();
  const errText = useErrText();
  const [name, setName] = useState(info.contract.customer.contactName ?? "");
  const [company, setCompany] = useState(info.contract.customer.company ?? "");
  const [title, setTitle] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const [consent, setConsent] = useState(false);
  const [ack, setAck] = useState(false);
  const [mode, setMode] = useState<"drawn" | "typed">("drawn");
  const [png, setPng] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const needAuth = company.trim().length > 0;
  const sigOk = mode === "drawn" ? !!png : typed.trim().length > 1;
  const valid = name.trim().length > 1 && title.trim().length > 0 && consent && ack && (!needAuth || authorized) && sigOk;
  const ins = info.contract.insurance;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await signApi.sign(token, {
        proof, name: name.trim(), company: company.trim(), title: title.trim(),
        authorized: needAuth ? authorized : true, consent, insuranceAck: ack,
        kind: mode, ...(mode === "drawn" && png ? { signaturePng: png } : {}),
      });
      onDone({ signatureId: r.signatureId, signedAt: r.signedAt });
    } catch (e) {
      if (e instanceof SignApiError && (e.code === "not_verified" || e.code === "no_code")) onProofLost();
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const insuranceText = ins.kind === "own_proof"
    ? t("sign.form.insuranceOwn")
    : ins.amount !== null ? t("sign.form.insuranceWaiver", { pct: ins.pct, amount: ins.amount }) : t("sign.form.insuranceWaiverNoAmount", { pct: ins.pct });

  const tabCls = (on: boolean) => cn("h-11 flex-1 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-primary", on ? "bg-navy text-white" : "bg-muted text-foreground hover:bg-accent");

  return (
    <form className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:p-6" aria-labelledby="sign-form-h" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <h2 id="sign-form-h" className="flex items-center gap-2 text-lg"><FileSignature className="size-5 text-navy" aria-hidden="true" />{t("sign.form.title")}</h2>
      <p className="flex items-center gap-2 text-sm text-success"><CircleCheck className="size-4" aria-hidden="true" />{t("sign.verify.verified")}</p>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sign-name">{t("sign.form.name")}</Label>
          <Input id="sign-name" value={name} autoComplete="name" required onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sign-title">{t("sign.form.jobTitle")}</Label>
          <Input id="sign-title" value={title} autoComplete="organization-title" required onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="sign-company">{t("sign.form.company")}</Label>
          <Input id="sign-company" value={company} autoComplete="organization" onChange={(e) => setCompany(e.target.value)} />
        </div>
      </div>

      {needAuth ? (
        <div className="flex items-start gap-3">
          <Checkbox id="sign-auth" checked={authorized} onCheckedChange={(v) => setAuthorized(v === true)} className="mt-0.5 size-5" />
          <Label htmlFor="sign-auth" className="text-sm font-normal leading-snug">{t("sign.form.authorized")}</Label>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3">
        <h3 className="text-sm font-semibold">{t("sign.form.insuranceTitle")}</h3>
        <p className="text-sm">{insuranceText}</p>
        <div className="flex items-start gap-3">
          <Checkbox id="sign-ack" checked={ack} onCheckedChange={(v) => setAck(v === true)} className="mt-0.5 size-5" />
          <Label htmlFor="sign-ack" className="text-sm font-normal leading-snug">{t("sign.form.insuranceAck")}</Label>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("sign.form.signature")}</h3>
        <div role="tablist" aria-label={t("sign.form.signature")} className="flex gap-2">
          <button type="button" role="tab" id="sign-tab-draw" aria-selected={mode === "drawn"} aria-controls="sign-panel" className={tabCls(mode === "drawn")} onClick={() => setMode("drawn")}>{t("sign.form.tabDraw")}</button>
          <button type="button" role="tab" id="sign-tab-type" aria-selected={mode === "typed"} aria-controls="sign-panel" className={tabCls(mode === "typed")} onClick={() => setMode("typed")}>{t("sign.form.tabType")}</button>
        </div>
        <div id="sign-panel" role="tabpanel" aria-labelledby={mode === "drawn" ? "sign-tab-draw" : "sign-tab-type"}>
          {mode === "drawn" ? (
            <SignaturePad onChange={setPng} label={t("sign.form.drawLabel")} hint={t("sign.form.drawHint")} clearLabel={t("sign.form.clear")} />
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor="sign-typed">{t("sign.form.typedLabel")}</Label>
              <Input id="sign-typed" value={typed} placeholder={t("sign.form.typedPlaceholder")} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              <div className="flex min-h-24 items-center justify-center overflow-hidden rounded-md border-2 border-dashed border-input bg-white px-3 py-4" aria-hidden="true">
                <span className="break-words text-center text-4xl italic text-navy" style={{ fontFamily: SCRIPT_FONT }}>{typed}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-start gap-3">
        <Checkbox id="sign-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5 size-5" />
        <Label htmlFor="sign-consent" className="text-sm font-normal leading-snug">{t("sign.form.consent")}</Label>
      </div>

      <p className="text-xs text-muted-foreground">{t("sign.form.legal")}</p>
      <p role="alert" aria-live="assertive" className={cn("text-sm text-destructive", !err && "sr-only")}>{err ?? ""}</p>
      <Button type="submit" size="lg" className="h-12 w-full sm:w-auto sm:self-start" disabled={!valid || busy}>
        {busy ? <Loader2 className="animate-spin" /> : <FileSignature />}{busy ? t("sign.form.submitting") : t("sign.form.submit")}
      </Button>
    </form>
  );
}

// ---------- page ----------
function StateCard({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border bg-card p-8 text-center" role="status">
      {icon}
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="max-w-md text-muted-foreground">{body}</p>
      {children}
    </div>
  );
}

export default function SigningPage({ lang }: { lang: "fr" | "en" }) {
  const { token = "" } = useParams();
  const { t, i18n } = useTranslation();
  const q = useQuery({
    queryKey: ["sign", token], queryFn: () => signApi.get(token), retry: false, refetchOnWindowFocus: false,
  });
  const info = q.data;
  const [proof, setProof] = useState<string | null>(null);
  const [done, setDone] = useState<{ signatureId: string; signedAt: string } | null>(null);

  const l: "fr" | "en" = info?.lang ?? lang;
  useEffect(() => { if (i18n.language !== l) void i18n.changeLanguage(l); }, [l, i18n]);
  useEffect(() => { document.title = `${t("sign.pageTitle")} · Arctic Cargo`; }, [t, l]);
  const langPaths = useMemo(() => ({ fr: `/signer/${encodeURIComponent(token)}`, en: `/sign/${encodeURIComponent(token)}` }), [token]);

  const pdfLink = (
    <Button asChild variant="outline"><a href={signApi.pdfUrl(token)} download><Download />{t("sign.downloadPdf")}</a></Button>
  );
  const errCode = q.error instanceof SignApiError ? q.error.code : null;

  let body: React.ReactNode;
  if (q.isLoading) {
    body = <p role="status" className="flex items-center justify-center gap-2 py-16 text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />{t("sign.loading")}</p>;
  } else if (q.isError || !info) {
    if (errCode === "not_found" || errCode === "expired" || errCode === "cancelled") {
      const k = errCode;
      body = <StateCard icon={<CircleX className="size-12 text-muted-foreground" aria-hidden="true" />} title={t(`sign.states.${k}.title`)} body={t(`sign.states.${k}.body`)} />;
    } else {
      body = (
        <StateCard icon={<CircleX className="size-12 text-muted-foreground" aria-hidden="true" />} title={t("sign.pageTitle")} body={t("sign.loadError")}>
          <Button variant="outline" onClick={() => void q.refetch()}>{t("sign.retry")}</Button>
        </StateCard>
      );
    }
  } else if (done || info.status === "signed") {
    const sid = done?.signatureId ?? info.signatureId ?? "";
    const at = done?.signedAt ?? info.signedAt;
    body = done ? (
      <StateCard icon={<CircleCheck className="size-14 text-success" aria-hidden="true" />} title={t("sign.done.title")} body={t("sign.done.body")}>
        <p className="text-sm">{t("sign.done.id", { id: sid })}</p>
        <p className="text-sm text-muted-foreground">{t("sign.done.date", { date: formatDateTime(at) })}</p>
        {pdfLink}
      </StateCard>
    ) : (
      <StateCard icon={<CircleCheck className="size-14 text-success" aria-hidden="true" />} title={t("sign.states.signed.title")} body={t("sign.states.signed.body", { date: formatDateTime(at), id: sid })}>
        {pdfLink}
      </StateCard>
    );
  } else if (info.status === "expired" || info.status === "cancelled") {
    body = <StateCard icon={<CircleX className="size-12 text-muted-foreground" aria-hidden="true" />} title={t(`sign.states.${info.status}.title`)} body={t(`sign.states.${info.status}.body`)} />;
  } else {
    body = (
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl">{info.title || t("sign.pageTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("sign.contractNo", { number: info.number })}</p>
        </div>
        <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:p-6" aria-labelledby="sign-read-h">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="sign-read-h" className="text-lg">{t("sign.contractHeading")}</h2>
            {pdfLink}
          </div>
          <ContractView info={info} />
          <p className="text-xs text-muted-foreground">{t("sign.scrollHint")}</p>
        </section>
        {!proof ? <VerifyStep token={token} info={info} onVerified={setProof} /> : <SignForm token={token} info={info} proof={proof} onDone={setDone} onProofLost={() => setProof(null)} />}
      </div>
    );
  }

  return (
    <PublicLayout embed={false} langPaths={langPaths}>
      <div className="mx-auto max-w-3xl px-4 py-6 sm:py-10">{body}</div>
    </PublicLayout>
  );
}
