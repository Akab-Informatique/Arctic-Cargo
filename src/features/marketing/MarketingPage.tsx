import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { CirclePause, CirclePlay, Eye, Megaphone, TriangleAlert } from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, Field, PageHeader, Panel, Pill, QueryBoundary, TableWrap, tableCls, tdCls, thCls, trCls, useMutate } from "../inventory/shared";
import type { MarketingLang, MarketingSent, MarketingUpcoming, PlanState } from "./types";
import "./i18n";

const STATE_TONE: Record<string, "ok" | "info" | "warning" | "danger" | "muted"> = {
  ready: "info", retry: "warning", sent: "ok", skipped: "muted", gave_up: "danger", no_email: "muted", suppressed: "danger", no_consent: "danger", already_booked: "muted", sending: "info", failed: "danger",
};

function StatusBar() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["marketing", "status"], queryFn: api.marketing.status });
  const toggle = useMutate((paused: boolean) => api.marketing.setPaused(paused), { invalidate: [["marketing"]] });
  const s = q.data;
  if (!s) return null;
  const blocks = [
    ...(s.company.includes("address") ? [t("mkt.blockAddress")] : []),
    ...(s.company.includes("contact") ? [t("mkt.blockContact")] : []),
    ...(s.company.includes("name") ? [t("mkt.blockName")] : []),
    ...(s.provider === "log" ? [t("mkt.blockProvider")] : []),
  ];
  return (
    <div className="mb-4 space-y-3">
      {blocks.map((b) => (
        <div key={b} role="alert" className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm text-[#6b4204]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>{b}</span>
        </div>
      ))}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${s.paused ? "border-warning/50 bg-warning/10" : "bg-card"}`}>
        <div className="min-w-0 text-sm">
          <p className="font-semibold">{s.paused ? t("mkt.pausedTitle") : t("mkt.runningTitle")}</p>
          <p className="text-muted-foreground">{s.paused ? t("mkt.pausedText", { days: s.catchUpDays }) : t("mkt.runningText")}</p>
        </div>
        {can("marketing", "edit") && (
          <Button type="button" variant={s.paused ? "default" : "outline"} onClick={() => toggle.mutate(!s.paused)} disabled={toggle.isPending}>
            {s.paused ? <CirclePlay aria-hidden="true" /> : <CirclePause aria-hidden="true" />}{s.paused ? t("mkt.resume") : t("mkt.pause")}
          </Button>
        )}
      </div>
    </div>
  );
}

function Upcoming() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["marketing", "upcoming"], queryFn: () => api.marketing.upcoming(30) });
  return (
    <Panel title={t("mkt.upcomingTitle")}>
      <QueryBoundary query={q}>
        {(rows: MarketingUpcoming[]) => rows.length === 0 ? <EmptyState text={t("mkt.upcomingEmpty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead><tr>{["sendDate", "customer", "email", "model", "rental", "newDate", "consent", "state"].map((k) => <th key={k} className={thCls}>{t(`mkt.cols.${k}`)}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.rentalId} className={trCls}>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDate(r.sendDate)}</td>
                    <td className={tdCls}>{r.company}</td>
                    <td className={tdCls + " break-all"}>{r.email}</td>
                    <td className={tdCls}>{r.modelName}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDate(r.startKey)}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDate(r.anniversary)}</td>
                    <td className={tdCls}>{r.basis ? t(`mkt.basis.${r.basis}`) : "–"}</td>
                    <td className={tdCls}><Pill tone={STATE_TONE[r.state]}>{t(`mkt.state.${r.state as PlanState}`)}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </Panel>
  );
}

function Sent() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["marketing", "sent"], queryFn: api.marketing.sent });
  return (
    <Panel title={t("mkt.sentTitle")}>
      <QueryBoundary query={q}>
        {(rows: MarketingSent[]) => rows.length === 0 ? <EmptyState text={t("mkt.sentEmpty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead><tr>{["sentAt", "customer", "email", "model", "newDate", "consent", "opened", "state"].map((k) => <th key={k} className={thCls}>{t(`mkt.cols.${k}`)}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={trCls}>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDateTime(r.sentAt ?? r.createdAt)}</td>
                    <td className={tdCls}>{r.company}</td>
                    <td className={tdCls + " break-all"}>{r.email}</td>
                    <td className={tdCls}>{r.modelName}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDate(r.anniversary)}</td>
                    <td className={tdCls}>{t(`mkt.basis.${r.basis}`)}</td>
                    <td className={tdCls + " tabular-nums"}>{r.renewUses}</td>
                    <td className={tdCls}><span title={r.error || undefined}><Pill tone={STATE_TONE[r.status]}>{t(`mkt.state.${r.status}`)}</Pill></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </Panel>
  );
}

function TemplateEditor({ lang }: { lang: MarketingLang }) {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["marketing", "template"], queryFn: api.marketing.templates });
  const [draft, setDraft] = useState<Partial<Record<MarketingLang, { subject: string; body: string }>>>({});
  const [html, setHtml] = useState<{ subject: string; html: string; problems: string[] } | null>(null);
  const saved = q.data?.[lang];
  const cur = draft[lang] ?? saved;
  const save = useMutate(() => api.marketing.saveTemplate(lang, cur!), { invalidate: [["marketing", "template"]], success: t("mkt.saved"), onSuccess: () => setDraft((d) => ({ ...d, [lang]: undefined })) });
  const prev = useMutate(() => api.marketing.preview(lang, cur!), { onSuccess: (r) => setHtml(r) });
  const edit = can("marketing", "edit");
  if (!cur) return null;
  const set = (k: "subject" | "body", v: string) => setDraft((d) => ({ ...d, [lang]: { ...cur, [k]: v } }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title={lang === "fr" ? "Français" : "English"}>
        <div className="space-y-3">
          <Field label={t("mkt.subject")} htmlFor={`mkt-subject-${lang}`}>
            <Input id={`mkt-subject-${lang}`} value={cur.subject} onChange={(e) => set("subject", e.target.value)} disabled={!edit} maxLength={200} />
          </Field>
          <Field label={t("mkt.body")} htmlFor={`mkt-body-${lang}`}>
            <Textarea id={`mkt-body-${lang}`} value={cur.body} onChange={(e) => set("body", e.target.value)} disabled={!edit} rows={14} maxLength={5000} className="font-mono text-sm" />
          </Field>
          <div className="flex flex-wrap gap-2">
            {edit && <Button type="button" onClick={() => save.mutate(undefined)} disabled={save.isPending || !draft[lang]}>{t("mkt.save")}</Button>}
            <Button type="button" variant="outline" onClick={() => prev.mutate(undefined)} disabled={prev.isPending}><Eye aria-hidden="true" />{t("mkt.preview")}</Button>
          </div>
        </div>
      </Panel>
      <Panel title={html ? t("mkt.previewTitle") : t("mkt.variablesTitle")}>
        {html ? (
          <div className="space-y-3">
            {html.problems.map((p) => {
              const [k, name] = p.split(":");
              return <p key={p} role="alert" className="text-sm font-medium text-destructive">{k === "unknown" ? t("mkt.problem.unknown", { name }) : t("mkt.problem.missing_link", { link: "{{link}}", interpolation: { escapeValue: false } })}</p>;
            })}
            <p className="text-sm"><span className="text-muted-foreground">{t("mkt.subject")} : </span><strong>{html.subject}</strong></p>
            <div className="max-h-[28rem] overflow-auto rounded-md border bg-white p-3" dangerouslySetInnerHTML={{ __html: html.html }} />
            <Button type="button" variant="ghost" size="sm" onClick={() => setHtml(null)}>{t("mkt.reset")}</Button>
          </div>
        ) : (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{t("mkt.templateIntro")}</p>
            <ul className="space-y-1.5 text-sm">
              {(["firstName", "company", "model", "date", "link", "companyName"] as const).map((v) => (
                <li key={v}><code className="rounded bg-muted px-1.5 py-0.5 text-xs">{`{{${v}}}`}</code> <span className="text-muted-foreground">{t(`mkt.var.${v}`)}</span></li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

function Unsubscribed() {
  const { t } = useTranslation();
  const can = useCan();
  const q = useQuery({ queryKey: ["marketing", "suppressions"], queryFn: api.marketing.suppressions });
  const [email, setEmail] = useState("");
  const add = useMutate((e: string) => api.marketing.addSuppression(e), { invalidate: [["marketing"]], success: t("mkt.unsubAdded"), onSuccess: () => setEmail("") });
  return (
    <div className="space-y-4">
      <Panel>
        <p className="mb-3 text-sm text-muted-foreground">{t("mkt.unsubIntro")}</p>
        {can("marketing", "edit") && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (email.trim()) add.mutate(email.trim()); }}>
            <Field label={t("mkt.unsubAdd")} hint={t("mkt.unsubAddHint")} htmlFor="mkt-unsub-add" className="min-w-0 flex-1 basis-64">
              <Input id="mkt-unsub-add" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("mkt.unsubPlaceholder")} />
            </Field>
            <Button type="submit" disabled={add.isPending || !email.trim()}>{t("mkt.unsubAdd")}</Button>
          </form>
        )}
      </Panel>
      <Panel>
        <QueryBoundary query={q}>
          {(rows) => rows.length === 0 ? <EmptyState text={t("mkt.unsubEmpty")} /> : (
            <TableWrap>
              <table className={tableCls}>
                <thead><tr><th className={thCls}>{t("mkt.cols.email")}</th><th className={thCls}>{t("mkt.unsubDate")}</th><th className={thCls}>Source</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.id} className={trCls}>
                    <td className={tdCls + " break-all"}>{r.email}</td>
                    <td className={tdCls + " whitespace-nowrap"}>{formatDateTime(r.createdAt)}</td>
                    <td className={tdCls}>{t(`mkt.src.${r.source}`)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </TableWrap>
          )}
        </QueryBoundary>
      </Panel>
    </div>
  );
}

export default function MarketingPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState("sends");
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={<span className="inline-flex items-center gap-2"><Megaphone className="size-6" aria-hidden="true" />{t("mkt.title")}</span>} subtitle={t("mkt.subtitle")} />
      <StatusBar />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          {(["sends", "template", "unsub"] as const).map((k) => <TabsTrigger key={k} value={k}>{t(`mkt.tabs.${k}`)}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="sends" className="mt-3 space-y-4"><Upcoming /><Sent /></TabsContent>
        <TabsContent value="template" className="mt-3 space-y-4"><TemplateEditor lang="fr" /><TemplateEditor lang="en" /></TabsContent>
        <TabsContent value="unsub" className="mt-3"><Unsubscribed /></TabsContent>
      </Tabs>
    </div>
  );
}
