import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Check, ChevronDown, Circle, Download, FileSignature, Hourglass, Mail, Send, TimerReset, Unlock, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Rental } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "./shared";
import { useInvalidateSchedule } from "./lib";
import "./i18n.contract";

type Dlg = null | "send" | "resend" | "cancel" | "release";

/** "Held" (Retenue) = tentative rental with a hold timestamp. */
export function isHeld(r: { status?: string; heldAt?: string | null }): boolean {
  return r.status === "tentative" && !!r.heldAt;
}

/** "Contrat et retenue": e-signature request, hold alerts and hold actions of a rental. */
export function RentalContract({ rental }: { rental: Rental }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const invalidate = useInvalidateSchedule();
  const [dlg, setDlg] = useState<Dlg>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [showEvents, setShowEvents] = useState(false);
  const id = rental.id;
  const canView = can("rentals", "view");
  const canEdit = can("rentals", "edit");
  const q = useQuery({ queryKey: ["rental-contract", id], queryFn: () => api.rentals.contract(id), enabled: canView });
  if (!canView) return null;
  const c = q.data;
  if (!c) {
    return q.isError ? (
      <section className="rounded-lg border bg-card p-4" aria-label={t("contract.title")}>
        <h2 className="text-base">{t("contract.title")}</h2>
        <p role="alert" className="mt-2 text-sm text-destructive">{errorMessage(q.error, t) || t("contract.loadError")}</p>
      </section>
    ) : null;
  }

  const tentative = c.status === "tentative";
  const latest = c.latest;
  const steps: { key: string; label: string; at: string | null }[] = [
    { key: "sent", label: t("contract.steps.sent"), at: c.contractSentAt },
    { key: "signed", label: t("contract.steps.signed"), at: c.contractSignedAt },
    { key: "deposit", label: t("contract.steps.deposit"), at: c.depositPaidAt },
    { key: "confirmed", label: t("contract.steps.confirmed"), at: c.confirmed ? "yes" : null },
  ];
  const noActive = !latest || latest.status === "cancelled" || latest.status === "expired";
  const sendReason = !c.send.canSend && c.send.reason ? t(`contract.reason.${c.send.reason}`) : null;

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(okMsg);
      setDlg(null);
      setReason("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["rentals", "one", id] }),
        qc.invalidateQueries({ queryKey: ["rental-contract", id] }),
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      invalidate();
    } catch (e) {
      toast.error(errorMessage(e, t));
      setDlg(null);
    } finally {
      setBusy(false);
    }
  };

  const statusLine = latest
    ? latest.status === "signed"
      ? t("contract.status.signed", { name: latest.signerName ?? "", date: formatDateTime(latest.signedAt), id: latest.signatureId ?? "" })
      : t(`contract.status.${latest.status}`, { date: formatDateTime(latest.expiresAt) })
    : null;
  const email = latest?.recipientEmail || c.send.email;
  const amber = "border-warning/40 bg-warning/10 text-[#8a5605]";

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4" aria-label={t("contract.title")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base">{t("contract.title")}</h2>
        {c.alert?.contractUnsignedHours != null ? <Badge variant="outline" className={amber}><Hourglass />{t("contract.alertContract", { h: c.alert.contractUnsignedHours })}</Badge> : null}
        {c.alert?.depositUnpaidHours != null ? <Badge variant="outline" className={amber}><Hourglass />{t("contract.alertDeposit", { h: c.alert.depositUnpaidHours })}</Badge> : null}
      </div>

      <ol className="grid gap-2 sm:grid-cols-4" aria-label={t("contract.title")}>
        {steps.map((s) => (
          <li key={s.key} className={cn("flex items-start gap-2 rounded-md border p-2 text-sm", s.at ? "border-success/40 bg-success/5" : "text-muted-foreground")}>
            {s.at ? <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <Circle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            <div className="min-w-0">
              <div className="font-medium">{s.label}</div>
              <div className="text-xs">{s.at ? (s.at === "yes" ? "" : formatDateTime(s.at)) : t("contract.notDone")}</div>
            </div>
          </li>
        ))}
      </ol>

      {tentative ? <p className="text-sm text-muted-foreground">{t("contract.note")}</p> : null}
      {statusLine ? <p role="status" className="flex items-start gap-2 text-sm"><FileSignature className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{statusLine}</p> : null}
      {latest && latest.status !== "signed" ? <p className="text-xs text-muted-foreground">{t("contract.sentTo", { email: latest.recipientEmail })}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        {latest?.status === "signed" ? (
          <Button type="button" variant="outline" onClick={() => window.open(`/api/rentals/${id}/contract/signed-pdf`, "_blank", "noopener")}><Download />{t("contract.downloadSigned")}</Button>
        ) : null}
        {canEdit && tentative ? (
          <>
            {noActive ? <Button type="button" disabled={!c.send.canSend || busy} onClick={() => setDlg("send")}><Send />{t("contract.send")}</Button> : null}
            {latest && latest.status !== "signed" ? <Button type="button" variant="outline" disabled={busy} onClick={() => setDlg("resend")}><Mail />{t("contract.resend")}</Button> : null}
            {latest?.status === "pending" ? <Button type="button" variant="outline" disabled={busy} onClick={() => setDlg("cancel")}><XCircle />{t("contract.cancel")}</Button> : null}
            {c.heldAt ? <Button type="button" variant="outline" disabled={busy} onClick={() => void run(() => api.rentals.extendHold(id), t("contract.extended"))}><TimerReset />{t("contract.extend")}</Button> : null}
            {c.heldAt ? <Button type="button" variant="destructive" disabled={busy} onClick={() => setDlg("release")}><Unlock />{t("contract.release")}</Button> : null}
          </>
        ) : null}
      </div>
      {canEdit && tentative && sendReason && noActive ? <p role="status" className="text-sm text-muted-foreground">{sendReason}</p> : null}

      {c.events.length > 0 ? (
        <div>
          <button type="button" className="flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline" aria-expanded={showEvents} onClick={() => setShowEvents((v) => !v)}>
            <ChevronDown className={cn("size-4 transition-transform", showEvents && "rotate-180")} aria-hidden="true" />{t("contract.events.title")} ({c.events.length})
          </button>
          {showEvents ? (
            <ul className="mt-2 divide-y rounded-md border text-sm">
              {c.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <span>{t(`contract.events.${e.event}`, { defaultValue: e.event })}</span>
                  <span className="text-xs text-muted-foreground">{formatDateTime(e.at)}{e.ip ? ` · ${e.ip}` : ""}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog open={dlg === "send"} onOpenChange={(o) => !o && setDlg(null)} busy={busy} title={t("contract.sendTitle")} description={t("contract.sendBody", { email: c.send.email })}
        confirmLabel={t("contract.send")} onConfirm={() => void run(() => api.rentals.sendContract(id), t("contract.sent", { email: c.send.email }))} />
      <ConfirmDialog open={dlg === "resend"} onOpenChange={(o) => !o && setDlg(null)} busy={busy} title={t("contract.resendTitle")} description={t("contract.resendBody", { email })}
        confirmLabel={t("contract.resend")} onConfirm={() => void run(() => api.rentals.resendContract(id), t("contract.resent"))} />
      <ConfirmDialog open={dlg === "cancel"} onOpenChange={(o) => !o && setDlg(null)} busy={busy} title={t("contract.cancelTitle")} description={t("contract.cancelBody")}
        confirmLabel={t("contract.cancelConfirm")} onConfirm={() => void run(() => api.rentals.cancelContract(id), t("contract.cancelled"))} />
      <Dialog open={dlg === "release"} onOpenChange={(o) => { if (!o) { setDlg(null); setReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("contract.releaseTitle")}</DialogTitle>
            <DialogDescription>{t("contract.releaseBody")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="release-reason">{t("contract.releaseReason")}</Label>
            <Textarea id="release-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required maxLength={500} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDlg(null); setReason(""); }}>{t("contract.keep")}</Button>
            <Button variant="destructive" disabled={busy || reason.trim().length === 0} onClick={() => void run(() => api.rentals.releaseHold(id, reason.trim()), t("contract.released"))}>{t("contract.releaseConfirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
