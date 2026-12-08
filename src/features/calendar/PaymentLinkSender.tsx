import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Link2 } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatMoney } from "@/lib/format";
import type { RentalFinance } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "./shared";
import "@/features/inventory/i18n.stripe";

/** Staff send a Stripe payment link (deposit or whole remaining invoice) to an email they confirm. Payments are recorded by the webhook. */
export function PaymentLinkSender({ rentalId, finance }: { rentalId: string; finance: RentalFinance | undefined }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<"deposit" | "full" | null>(null);
  const [result, setResult] = useState<{ url: string; note: string | null } | null>(null);
  const status = useQuery({ queryKey: ["stripe-status"], queryFn: api.stripe.status, enabled: can("rentals", "view") });
  const info = useQuery({ queryKey: ["rental-deposit-link", rentalId], queryFn: () => api.rentals.depositLinkStatus(rentalId), enabled: can("rentals", "view") });
  useEffect(() => { if (!touched && info.data?.email) setEmail(info.data.email); }, [info.data?.email, touched]);
  if (!can("rentals", "edit") || !finance) return null;

  const configured = !!status.data?.enabled;
  const depositDue = finance.depositDue ?? 0;
  const balanceDue = finance.balanceDue ?? 0;
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const send = async (type: "deposit" | "full") => {
    if (!emailOk) return toast.error(t("stripe.send.invalidEmail"));
    setBusy(type);
    try {
      const r = await api.stripe.sendPaymentLink(rentalId, { type, email: email.trim() });
      const note = r.email === "sent" ? null : t(r.email === "failed" ? "stripe.send.mailFailed" : "stripe.send.mailNotConfigured");
      setResult({ url: r.url, note });
      if (r.email === "sent") toast.success(t("stripe.send.sentTo", { email: r.to }));
      else toast.warning(note ?? "");
      await qc.invalidateQueries({ queryKey: ["stripe-links", rentalId] });
    } catch (err) {
      toast.error(errorMessage(err, t));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <h3 className="text-sm font-medium">{t("stripe.send.title")}</h3>
      {!configured && status.isSuccess ? <p className="rounded-md border bg-muted/50 p-2 text-sm text-muted-foreground">{t("stripe.send.notConfigured")}</p> : null}
      <Field label={t("stripe.send.email")} hint={t("stripe.send.emailHint")}>
        <Input id="pay-link-email" type="email" className="max-w-md" value={email} onChange={(e) => { setTouched(true); setEmail(e.target.value); }} />
      </Field>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button variant="outline" className="h-auto min-h-9 w-full whitespace-normal py-2 text-left sm:w-auto" disabled={!configured || depositDue <= 0 || busy !== null} title={depositDue <= 0 ? t("stripe.send.depositPaid") : undefined} onClick={() => void send("deposit")}>
          <Link2 />{t("stripe.send.deposit", { amount: formatMoney(depositDue) })}
        </Button>
        <Button variant="outline" className="h-auto min-h-9 w-full whitespace-normal py-2 text-left sm:w-auto" disabled={!configured || balanceDue <= 0 || busy !== null} title={balanceDue <= 0 ? t("stripe.send.nothingDue") : undefined} onClick={() => void send("full")}>
          <Link2 />{t("stripe.send.full", { amount: formatMoney(balanceDue) })}
        </Button>
      </div>
      {result ? (
        <div className="flex flex-col gap-1 rounded-md border p-2 text-sm">
          {result.note ? <p className="text-muted-foreground">{result.note}</p> : null}
          <div className="flex items-center gap-2">
            <Input readOnly aria-label={t("stripe.send.linkLabel")} value={result.url} onFocus={(e) => e.currentTarget.select()} />
            <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(result.url).then(() => toast.success(t("stripe.send.copied")))}>{t("stripe.send.copy")}</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
