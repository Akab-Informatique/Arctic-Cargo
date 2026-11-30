import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ShieldCheck, ShieldOff, Trash2, Upload } from "lucide-react";
import { api, fileUrl } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { useCan } from "@/lib/auth";
import type { Rental } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "./shared";
import "./i18n";

export function RentalInsuranceProof({ rental }: { rental: Rental }) {
  const { t } = useTranslation();
  const can = useCan();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const canEdit = can("rentals", "edit");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["rentals"] });

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(msg);
      refresh();
    } catch (e) {
      toast.error(errorMessage(e, t));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 className="text-base">{t("insProof.title")}</h2>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {rental.hasInsuranceProof ? <ShieldCheck className="size-4 text-success" /> : <ShieldOff className="size-4 text-muted-foreground" />}
        <span>{rental.hasInsuranceProof ? t("insProof.present") : t("insProof.missing")}</span>
        {rental.insuranceFileId ? <a className="text-primary underline" target="_blank" rel="noreferrer" href={fileUrl(rental.insuranceFileId)}>{t("insProof.view")}</a> : null}
        {canEdit ? (
          <div className="ml-auto flex gap-2">
            <input ref={input} type="file" accept="image/*,application/pdf" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run(() => api.rentals.uploadInsuranceProof(rental.id, f), t("insProof.uploaded")); }} />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}><Upload />{rental.insuranceFileId ? t("insProof.replace") : t("insProof.upload")}</Button>
            {rental.insuranceFileId ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(true)}><Trash2 />{t("insProof.remove")}</Button> : null}
          </div>
        ) : null}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} busy={busy} title={t("insProof.removeTitle")} confirmLabel={t("insProof.remove")} onConfirm={() => void run(() => api.rentals.removeInsuranceProof(rental.id), t("insProof.removed"))} />
    </section>
  );
}
