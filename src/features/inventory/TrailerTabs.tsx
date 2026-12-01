import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Download, Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError, fileUrl } from "@/lib/api";
import { formatDate, formatDateTime, fromLocalInput, toLocalInput } from "@/lib/format";
import { DOCUMENT_TYPES, type DocumentType, type Period, type PeriodKind, type TrailerDocument } from "@/lib/types";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ConfirmDialog, EmptyState, Field, FormDialog, Panel, Pill, QueryBoundary, SimpleSelect, TableWrap,
  expiryState, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";

// ---------- documents ----------
export function DocumentsTab({ trailerId }: { trailerId: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("documents", "edit");
  const canDelete = can("documents", "delete");
  const q = useQuery({ queryKey: ["trailer-docs", trailerId], queryFn: () => api.documents.listForTrailer(trailerId) });
  const edit = useDisclosure<TrailerDocument | "new">();
  const del = useDisclosure<TrailerDocument>();
  const inv = [["trailer-docs"], ["trailer"], ["dashboard"]];
  const remove = useMutate((id: string) => api.documents.remove(id), { invalidate: inv, success: t("common.deleted"), onSuccess: () => del.hide() });

  return (
    <Panel
      title={t("inv.trailers.tabs.documents")}
      actions={canEdit && <Button size="sm" onClick={() => edit.show("new")}><Plus />{t("inv.docs.add")}</Button>}
    >
      <QueryBoundary query={q}>
        {(docs) => docs.length === 0 ? <EmptyState text={t("inv.docs.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.docs.type")}</th>
                  <th className={thCls}>{t("inv.docs.title")}</th>
                  <th className={thCls}>{t("inv.docs.issuedAt")}</th>
                  <th className={thCls}>{t("inv.docs.expiresAt")}</th>
                  <th className={thCls} />
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => {
                  const ex = expiryState(d.expiresAt);
                  return (
                    <tr key={d.id} className={trCls}>
                      <td className={tdCls}>{t(`inv.docs.types.${d.type}`)}</td>
                      <td className={`${tdCls} font-medium`}>{d.title}</td>
                      <td className={tdCls}>{d.issuedAt ? formatDate(d.issuedAt) : t("inv.common.dash")}</td>
                      <td className={tdCls}>
                        <span className="mr-2">{d.expiresAt ? formatDate(d.expiresAt) : t("inv.common.dash")}</span>
                        {ex === "expired" && <Pill tone="danger">{t("inv.docs.expired")}</Pill>}
                        {ex === "soon" && <Pill tone="warning">{t("inv.docs.expiresSoon")}</Pill>}
                      </td>
                      <td className={`${tdCls} whitespace-nowrap text-right`}>
                        <Button asChild size="icon-xs" variant="ghost" aria-label={t("inv.common.download")}>
                          <a href={fileUrl(d.fileId)} target="_blank" rel="noreferrer" download><Download /></a>
                        </Button>
                        {canEdit && <Button size="icon-xs" variant="ghost" aria-label={t("common.edit")} onClick={() => edit.show(d)}><Pencil /></Button>}
                        {canDelete && <Button size="icon-xs" variant="ghost" aria-label={t("common.delete")} onClick={() => del.show(d)}><Trash2 /></Button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
      {edit.value && <DocumentDialog trailerId={trailerId} doc={edit.value === "new" ? null : edit.value} onClose={edit.hide} invalidate={inv} />}
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.docs.deleteTitle")}
        description={t("inv.docs.deleteText", { title: del.value?.title ?? "" })} pending={remove.isPending}
        onConfirm={() => del.value && remove.mutate(del.value.id)}
      />
    </Panel>
  );
}

function DocumentDialog({ trailerId, doc, onClose, invalidate }: { trailerId: string; doc: TrailerDocument | null; onClose: () => void; invalidate: string[][] }) {
  const { t } = useTranslation();
  const file = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<DocumentType>(doc?.type ?? "registration");
  const [title, setTitle] = useState(doc?.title ?? "");
  const [issuedAt, setIssuedAt] = useState(doc?.issuedAt?.slice(0, 10) ?? "");
  const [expiresAt, setExpiresAt] = useState(doc?.expiresAt?.slice(0, 10) ?? "");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutate(
    async () => {
      const f = file.current?.files?.[0];
      if (doc) return api.documents.update(doc.id, { type, title: title.trim(), issuedAt: issuedAt || null, expiresAt: expiresAt || null });
      return api.documents.upload(trailerId, { file: f as File, type, title: title.trim(), issuedAt: issuedAt || null, expiresAt: expiresAt || null });
    },
    { invalidate, success: t("common.saved"), onSuccess: onClose },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={doc ? t("inv.docs.editTitle") : t("inv.docs.addTitle")} pending={m.isPending}
      onSubmit={() => {
        const e: Record<string, string> = {};
        if (!doc && !file.current?.files?.[0]) e.file = t("inv.docs.fileRequired");
        if (!title.trim()) e.title = t("inv.common.required");
        if (issuedAt && expiresAt && expiresAt < issuedAt) e.expiresAt = t("inv.periods.endAfterStart");
        setErrs(e);
        if (!Object.keys(e).length) m.mutate();
      }}
    >
      {!doc && (
        <Field label={t("inv.docs.file")} htmlFor="df" error={errs.file}>
          <Input id="df" ref={file} type="file" onChange={(e) => { if (!title && e.target.files?.[0]) setTitle(e.target.files[0].name.replace(/\.[^.]+$/, "")); }} />
        </Field>
      )}
      <Field label={t("inv.docs.type")}>
        <SimpleSelect value={type} onChange={(v) => setType(v as DocumentType)} options={DOCUMENT_TYPES.map((k) => ({ value: k, label: t(`inv.docs.types.${k}`) }))} />
      </Field>
      <Field label={t("inv.docs.title")} htmlFor="dti" error={errs.title}><Input id="dti" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("inv.docs.issuedAt")} htmlFor="di"><Input id="di" type="date" value={issuedAt} onChange={(e) => setIssuedAt(e.target.value)} /></Field>
        <Field label={t("inv.docs.expiresAt")} htmlFor="de" error={errs.expiresAt}><Input id="de" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></Field>
      </div>
    </FormDialog>
  );
}

// ---------- periods ----------
const KIND_TONE: Record<PeriodKind, "info" | "warning" | "muted"> = { rental: "info", maintenance: "warning", block: "muted", hold: "info" };

export function PeriodsTab({ trailerId }: { trailerId: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const add = useDisclosure();
  const start = new Date(Date.now() - 86400_000).toISOString();
  const end = new Date(Date.now() + 365 * 86400_000).toISOString();
  const q = useQuery({
    queryKey: ["trailer-periods", trailerId], queryFn: () => api.periods.list({ start, end, trailerId }),
  });
  return (
    <Panel
      title={t("inv.periods.upcoming")}
      actions={can("calendar", "edit") && <Button size="sm" onClick={() => add.show()}><Plus />{t("inv.periods.add")}</Button>}
    >
      <QueryBoundary query={q}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("inv.periods.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.periods.kind")}</th>
                  <th className={thCls}>{t("inv.periods.start")}</th>
                  <th className={thCls}>{t("inv.periods.end")}</th>
                  <th className={thCls}>{t("inv.periods.titleLabel")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p: Period) => (
                  <tr key={p.id} className={trCls}>
                    <td className={tdCls}><Pill tone={KIND_TONE[p.kind]}>{t(`inv.periods.kinds.${p.kind}`)}</Pill></td>
                    <td className={`${tdCls} whitespace-nowrap`}>{formatDateTime(p.startAt)}</td>
                    <td className={`${tdCls} whitespace-nowrap`}>{formatDateTime(p.endAt)}</td>
                    <td className={tdCls}>
                      {p.rental ? <span>{p.rental.customerCompany}</span> : p.title || t("inv.common.dash")}
                      {p.notes && !p.rental && <div className="text-xs text-muted-foreground">{p.notes}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
      <p className="mt-3 text-xs text-muted-foreground">
        {t("inv.periods.readOnlyHint")} {can("calendar", "view") && <Link to="/calendar" className="text-primary hover:underline">{t("nav.calendar")}</Link>}
      </p>
      {add.open && <PeriodDialog trailerId={trailerId} onClose={add.hide} />}
    </Panel>
  );
}

function PeriodDialog({ trailerId, onClose }: { trailerId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const now = toLocalInput(new Date());
  const [kind, setKind] = useState<"maintenance" | "block">("maintenance");
  const [startAt, setStartAt] = useState(now);
  const [endAt, setEndAt] = useState(toLocalInput(new Date(Date.now() + 86400_000)));
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const m = useMutate(
    (force: boolean) => api.periods.create({
      trailerId, kind, startAt: fromLocalInput(startAt), endAt: fromLocalInput(endAt), title: title.trim(), notes, ...(force ? { force: true } : {}),
    } as never),
    { invalidate: [["trailer-periods"], ["trailer"]], success: t("inv.periods.created"), onSuccess: onClose },
  );
  const submit = async (force: boolean) => {
    if (!startAt || !endAt) return setErr(t("inv.common.required"));
    if (fromLocalInput(endAt) <= fromLocalInput(startAt)) return setErr(t("inv.periods.endAfterStart"));
    setErr(null);
    setConflicts([]);
    try {
      await m.mutateAsync(force);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflicts(e.conflicts.map((c) => `${t(`inv.periods.kinds.${c.kind}`)} · ${formatDateTime(c.startAt)} → ${formatDateTime(c.endAt)}${c.title ? ` · ${c.title}` : ""}`));
        setErr(e.message);
      }
    }
  };
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={t("inv.periods.addTitle")} pending={m.isPending} onSubmit={() => void submit(false)}>
      <Field label={t("inv.periods.kind")}>
        <SimpleSelect value={kind} onChange={(v) => setKind(v as "maintenance" | "block")} options={[
          { value: "maintenance", label: t("inv.periods.kinds.maintenance") }, { value: "block", label: t("inv.periods.kinds.block") },
        ]} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("inv.periods.start")} htmlFor="ps"><Input id="ps" type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></Field>
        <Field label={t("inv.periods.end")} htmlFor="pe"><Input id="pe" type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} /></Field>
      </div>
      <Field label={t("inv.periods.titleLabel")} htmlFor="pt"><Input id="pt" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      <Field label={t("inv.periods.notes")} htmlFor="pn"><Textarea id="pn" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      {conflicts.length > 0 && (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs">
          <div className="mb-1 font-medium">{t("inv.periods.conflictTitle")}</div>
          <ul className="list-disc pl-4">{conflicts.map((c, i) => <li key={i}>{c}</li>)}</ul>
          {can.flag("rentals.force_conflict") && (
            <Button type="button" size="sm" variant="destructive" className="mt-2" disabled={m.isPending} onClick={() => void submit(true)}>{t("inv.periods.force")}</Button>
          )}
        </div>
      )}
    </FormDialog>
  );
}

