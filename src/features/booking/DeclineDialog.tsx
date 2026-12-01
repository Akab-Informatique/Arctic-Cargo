import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/features/calendar/shared";
import "./i18n";

export function DeclineDialog({ id, open, onOpenChange, onDone }: { id: string; open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [message, setMessage] = useState("");
  const decline = useMutation({
    mutationFn: () => api.bookingRequests.decline(id, message.trim() || undefined),
    onSuccess: () => { toast.success(t("booking.detail.declined")); setMessage(""); onOpenChange(false); onDone(); },
    onError: (e) => toast.error(errorMessage(e, t)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!decline.isPending) onOpenChange(o); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("booking.detail.declineTitle")}</DialogTitle>
          <DialogDescription>{t("booking.detail.declineText")}</DialogDescription>
        </DialogHeader>
        <Field label={t("booking.detail.declineMessage")} hint={t("booking.detail.declineHint")}>
          <Textarea rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={decline.isPending}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={() => decline.mutate()} disabled={decline.isPending}>{t("booking.detail.declineConfirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
