import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileText, Mail, ScrollText } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import { formatDateTime, formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "./shared";
import "./i18n.docs";

/** Quote PDF, contract PDF and "Envoyer le lien de dépôt" for a saved rental (rentalId undefined = not saved yet). */
export function RentalDocActions({ rentalId, unsaved }: { rentalId?: string; unsaved?: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const canView = can("rentals", "view");
  const canEdit = can("rentals", "edit");
  const status = useQuery({ queryKey: ["rental-deposit-link", rentalId], queryFn: () => api.rentals.depositLinkStatus(rentalId!), enabled: !!rentalId && canView });
  if (!canView) return null;

  const open = (kind: "quote-pdf" | "contract-pdf") => window.open(`/api/rentals/${rentalId}/${kind}`, "_blank", "noopener");
  const s = status.data;
  const disabledReason = !rentalId ? t("rentalDocs.saveFirst") : s && !s.canSend && s.reason ? t(`rentalDocs.reason.${s.reason}`) : null;
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.rentals.sendDepositLink(rentalId!);
      toast.success(t("rentalDocs.sent", { email: r.sentTo }));
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: ["rental-deposit-link", rentalId] });
      await qc.invalidateQueries({ queryKey: ["rentals", "one", rentalId] });
    } catch (err) {
      toast.error(errorMessage(err, t));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4" aria-label={t("rentalDocs.title")}>
      <h2 className="text-base">{t("rentalDocs.title")}</h2>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={!rentalId} onClick={() => open("quote-pdf")}><FileText />{t("rentalDocs.quotePdf")}</Button>
        <Button type="button" variant="outline" disabled={!rentalId} onClick={() => open("contract-pdf")}><ScrollText />{t("rentalDocs.contractPdf")}</Button>
        {canEdit ? (
          <Button type="button" disabled={!!disabledReason || !s || busy} title={disabledReason ?? undefined} onClick={() => setConfirm(true)}><Mail />{t("rentalDocs.sendDeposit")}</Button>
        ) : null}
        {s?.sentAt ? <span className="text-sm text-muted-foreground">{t("rentalDocs.sentAt", { date: formatDateTime(s.sentAt) })}{s.sentTo ? ` ${t("rentalDocs.sentTo", { email: s.sentTo })}` : ""}</span> : null}
      </div>
      {canEdit && disabledReason ? <p role="status" className="text-sm text-muted-foreground">{disabledReason}</p> : null}
      {rentalId && unsaved ? <p className="text-xs text-muted-foreground">{t("rentalDocs.unsavedHint")}</p> : null}
      <ConfirmDialog
        open={confirm} onOpenChange={setConfirm} busy={busy} title={t("rentalDocs.confirmTitle")} confirmLabel={t("rentalDocs.confirmSend")}
        description={s ? t("rentalDocs.confirmBody", { email: s.email, amount: formatMoney(s.amount) }) : undefined} onConfirm={() => void send()}
      />
    </section>
  );
}
