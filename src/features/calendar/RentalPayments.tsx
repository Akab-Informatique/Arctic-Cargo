import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Landmark, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney, fromLocalInput, toLocalInput } from "@/lib/format";
import { PAYMENT_KINDS, PAYMENT_METHODS, type PaymentKind, type PaymentMethod, type Rental, type RentalFinance } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, ErrorBox, Field, NativeSelect } from "./shared";
import { StripeLinks } from "./StripeLinks";
import { PaymentLinkSender } from "./PaymentLinkSender";
import { PaymentStatusBadge } from "./PriceBreakdown";
import "./i18n";

function defaultAmount(kind: PaymentKind, f: RentalFinance | undefined): string {
  if (!f) return "";
  const v = kind === "deposit" ? Math.max(0, f.depositDue ?? 0) : kind === "balance" ? Math.max(0, f.balanceDue ?? 0) : 0;
  return v > 0 ? String(v) : "";
}

function PaymentDialog({ rentalId, finance, open, onClose, onSaved }: { rentalId: string; finance: RentalFinance | undefined; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const initialKind: PaymentKind = finance && finance.depositDue > 0 ? "deposit" : "balance";
  const [kind, setKind] = useState<PaymentKind>(initialKind);
  const [amount, setAmount] = useState(defaultAmount(initialKind, finance));
  const [method, setMethod] = useState<PaymentMethod>("transfer");
  const [paidAt, setPaidAt] = useState(() => toLocalInput(new Date()));
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changeKind = (k: PaymentKind) => {
    setKind(k);
    setAmount(defaultAmount(k, finance));
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount.replace(",", "."));
    if (!isFinite(n) || n <= 0) return setError(t("pay.amountInvalid"));
    setError(null);
    setBusy(true);
    try {
      await api.rentals.addPayment(rentalId, { kind, amount: n, method, paidAt: paidAt ? fromLocalInput(paidAt) : undefined, reference, notes });
      toast.success(t("pay.saved"));
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t("pay.recordTitle")}</DialogTitle>
            <DialogDescription className="sr-only">{t("pay.recordTitle")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("pay.kindLabel")}>
              <NativeSelect value={kind} onChange={(e) => changeKind(e.target.value as PaymentKind)}>
                {PAYMENT_KINDS.map((k) => <option key={k} value={k}>{t(`pay.kind.${k}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field label={t("pay.amount")}><Input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
            <Field label={t("pay.methodLabel")}>
              <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`pay.method.${m}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field label={t("pay.paidAt")}><Input type="datetime-local" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></Field>
          </div>
          <Field label={t("pay.reference")}><Input value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} /></Field>
          <Field label={t("pay.notes")}><Textarea rows={2} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} /></Field>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Virement reçu": amount, date and note; recorded as a transfer payment and audited (transfer_received). */
function TransferDialog({ rentalId, finance, announced, open, onClose, onSaved }: { rentalId: string; finance: RentalFinance | undefined; announced: number | null; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const kind0: "deposit" | "balance" = finance && finance.depositDue > 0 ? "deposit" : "balance";
  const [kind, setKind] = useState<"deposit" | "balance" | "other">(kind0);
  const due = (k: string) => (k === "deposit" ? finance?.depositDue : k === "balance" ? finance?.balanceDue : 0) ?? 0;
  const [amount, setAmount] = useState(() => String(due(kind0) > 0 ? due(kind0) : announced ?? ""));
  const [paidAt, setPaidAt] = useState(() => toLocalInput(new Date()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount.replace(",", "."));
    if (!isFinite(n) || n <= 0) return setError(t("pay.transfer.invalid"));
    setBusy(true);
    try {
      await api.rentals.transferReceived(rentalId, { kind, amount: n, paidAt: paidAt ? fromLocalInput(paidAt) : undefined, note });
      toast.success(t("pay.transfer.saved"));
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t("pay.transfer.title")}</DialogTitle>
            <DialogDescription>{t("pay.transfer.pendingHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("pay.transfer.kind")}>
              <NativeSelect value={kind} onChange={(e) => { const k = e.target.value as "deposit" | "balance" | "other"; setKind(k); if (due(k) > 0) setAmount(String(due(k))); }}>
                {(["deposit", "balance", "other"] as const).map((k) => <option key={k} value={k}>{t(`pay.kind.${k}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field label={t("pay.transfer.amount")}><Input inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          </div>
          <Field label={t("pay.transfer.date")}><Input type="datetime-local" value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></Field>
          <Field label={t("pay.transfer.note")}><Textarea rows={2} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></Field>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={busy}>{t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex flex-col rounded-md border bg-background p-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>{value}</span>
    </div>
  );
}

export function RentalPaymentsSection({ rental }: { rental: Rental }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState(false);
  const [transferDialog, setTransferDialog] = useState(false);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const q = useQuery({ queryKey: ["rentals", "payments", rental.id], queryFn: () => api.rentals.payments(rental.id) });
  const f = q.data?.finance;

  const refresh = () => {
    for (const k of ["rentals", "agenda", "cal-rental", "periods", "customers"]) void qc.invalidateQueries({ queryKey: [k] });
  };
  const remove = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api.rentals.removePayment(rental.id, toDelete);
      toast.success(t("pay.deleted"));
      setToDelete(null);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, t));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base">{t("pay.title")}</h2>
        {f ? <PaymentStatusBadge status={f.paymentStatus} /> : null}
        {can("rentals", "edit") ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setTransferDialog(true)}><Landmark />{t("pay.transfer.button")}</Button>
            <Button size="sm" onClick={() => setDialog(true)}><Plus />{t("pay.record")}</Button>
          </div>
        ) : null}
      </div>
      {q.isError ? <ErrorBox message={errorMessage(q.error, t) || t("pay.loadError")} onRetry={() => void q.refetch()} /> : null}
      {f ? (
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <Stat label={t("pay.summary.total")} value={formatMoney(f.total)} strong />
          <Stat label={t("pay.summary.deposit")} value={formatMoney(f.depositAmount)} />
          <Stat label={t("pay.summary.paid")} value={formatMoney(f.amountPaid)} />
          <Stat label={t("pay.summary.balance")} value={formatMoney(f.balanceDue)} strong />
          {f.balanceDueAt ? <p className="col-span-2 text-xs text-muted-foreground md:col-span-4">{t("price.balanceDue", { date: formatDateTime(f.balanceDueAt) })}</p> : null}
        </div>
      ) : null}
      {q.data?.transfer?.requested && f && f.depositDue > 0 ? (
        <p className="rounded-md border border-primary/40 bg-primary/10 p-3 text-sm">
          {t(q.data.transfer.info?.feeRemoved ? "pay.transfer.announcedNoFee" : "pay.transfer.announced", { deposit: formatMoney(q.data.transfer.info?.deposit ?? f.depositDue) })}{" "}
          {t("pay.transfer.pendingHint")}
          {!q.data.transfer.bankConfigured ? <span className="mt-1 block text-muted-foreground">{t("pay.transfer.bankMissing")}</span> : null}
        </p>
      ) : null}
      {q.data && q.data.payments.length === 0 ? <p className="text-sm text-muted-foreground">{t("pay.empty")}</p> : null}
      {q.data && q.data.payments.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-md border text-sm">
          {q.data.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <span className="font-medium">{t(`pay.kind.${p.kind}`)}</span>
              <span className={`tabular-nums ${p.kind === "refund" ? "text-destructive" : ""}`}>{p.kind === "refund" ? "-" : ""}{formatMoney(p.amount)}</span>
              <span className="text-muted-foreground">{t(`pay.method.${p.method}`)}</span>
              <span className="text-muted-foreground">{formatDateTime(p.paidAt)}</span>
              {p.reference ? <span className="text-muted-foreground">#{p.reference}</span> : null}
              {p.notes ? <span className="basis-full text-xs text-muted-foreground">{p.notes}</span> : null}
              {can("rentals", "delete") ? (
                <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={t("common.delete")} onClick={() => setToDelete(p.id)}><Trash2 /></Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <PaymentLinkSender rentalId={rental.id} finance={f} />
      <StripeLinks rentalId={rental.id} finance={f} />
      {transferDialog ? <TransferDialog rentalId={rental.id} finance={f} announced={q.data?.transfer?.info?.deposit ?? null} open onClose={() => setTransferDialog(false)} onSaved={() => { setTransferDialog(false); refresh(); }} /> : null}
      {dialog ? <PaymentDialog rentalId={rental.id} finance={f} open={dialog} onClose={() => setDialog(false)} onSaved={() => { setDialog(false); refresh(); }} /> : null}
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} busy={deleting} title={t("pay.deleteTitle")} description={t("pay.deleteBody")} confirmLabel={t("common.delete")} onConfirm={() => void remove()} />
    </section>
  );
}
