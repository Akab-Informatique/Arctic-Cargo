import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { RentalFinance, StripeLinkKind } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, NativeSelect } from "./shared";
import "@/features/inventory/i18n.stripe";

const KINDS: StripeLinkKind[] = ["deposit", "balance", "other"];

/** "Paiement en ligne (Stripe)" block of the rental Paiements panel: links list + "Envoyer un lien de paiement". */
export function StripeLinks({ rentalId, finance }: { rentalId: string; finance: RentalFinance | undefined }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<StripeLinkKind>("deposit");
  const [amount, setAmount] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const status = useQuery({ queryKey: ["stripe-status"], queryFn: api.stripe.status, enabled: can("rentals", "view") });
  const links = useQuery({ queryKey: ["stripe-links", rentalId], queryFn: () => api.stripe.links(rentalId), enabled: !!status.data?.enabled });
  if (!status.data?.enabled) return null;

  const suggested = (k: StripeLinkKind) => (k === "deposit" ? finance?.depositDue : k === "balance" ? finance?.balanceDue : 0) ?? 0;
  const pick = (k: StripeLinkKind) => { setKind(k); setAmount(k === "other" ? "" : String(suggested(k))); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const n = Number(amount.replace(",", "."));
      const r = await api.stripe.createLink(rentalId, { kind, amount: kind === "other" ? n : undefined, sendEmail });
      toast[r.email === "failed" ? "error" : "success"](t(r.email === "sent" || r.email === "logged" ? "stripe.links.sent" : r.email === "failed" ? "stripe.links.mailFailed" : r.session.customerEmail ? "stripe.links.created" : "stripe.links.noEmail"));
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ["stripe-links", rentalId] });
    } catch (err) {
      toast.error(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-medium">{t("stripe.links.title")}</h3>
        {status.data.mode === "test" ? <span className="rounded bg-muted px-2 py-0.5 text-xs">TEST</span> : null}
        {can("rentals", "edit") ? (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => { pick(finance && finance.depositDue > 0 ? "deposit" : "balance"); setOpen(true); }}>
            <Link2 />{t("stripe.links.send")}
          </Button>
        ) : null}
      </div>
      {links.data && links.data.length === 0 ? <p className="text-sm text-muted-foreground">{t("stripe.links.empty")}</p> : null}
      {links.data && links.data.length > 0 ? (
        <ul className="flex flex-col divide-y rounded-md border text-sm">
          {links.data.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
              <span className="font-medium">{t(`stripe.links.${l.kind}`)}</span>
              <span className="tabular-nums">{formatMoney(l.amount)}</span>
              <span className={l.status === "completed" ? "text-success" : "text-muted-foreground"}>{t(`stripe.links.status.${l.status}`)}</span>
              <span className="text-xs text-muted-foreground">{t(`stripe.links.source.${l.source}`)}</span>
              {l.status === "open" && l.expiresAt ? <span className="text-xs text-muted-foreground">{t("stripe.links.expires", { date: formatDateTime(l.expiresAt) })}</span> : null}
              {l.status === "completed" && l.paidAt ? <span className="text-xs text-muted-foreground">{t("stripe.links.paidAt", { date: formatDateTime(l.paidAt) })}</span> : null}
              {l.status === "open" ? (
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void navigator.clipboard.writeText(l.url).then(() => toast.success(t("stripe.links.copied")))}>{t("stripe.links.copy")}</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <Dialog open onOpenChange={(o) => !o && setOpen(false)}>
          <DialogContent className="sm:max-w-md">
            <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
              <DialogHeader>
                <DialogTitle>{t("stripe.links.send")}</DialogTitle>
                <DialogDescription className="sr-only">{t("stripe.links.send")}</DialogDescription>
              </DialogHeader>
              <Field label={t("stripe.links.kind")}>
                <NativeSelect value={kind} onChange={(e) => pick(e.target.value as StripeLinkKind)}>
                  {KINDS.map((k) => <option key={k} value={k}>{t(`stripe.links.${k}`)}</option>)}
                </NativeSelect>
              </Field>
              <Field label={t("stripe.links.amount")}>
                <Input inputMode="decimal" required value={amount} readOnly={kind !== "other"} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
                {t("stripe.links.sendEmail")}
              </label>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
                <Button type="submit" disabled={busy}>{t("stripe.links.create")}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
