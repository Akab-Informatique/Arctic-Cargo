import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { fromLocalInput, toLocalInput } from "@/lib/format";
import type { Period } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Field, useConflictGuard } from "./shared";
import { useInvalidateSchedule } from "./lib";
import "./i18n";

type Kind = "rental" | "maintenance" | "block";

export type PeriodDraft = { trailerId: string; unit: string; startAt: string; endAt: string };

/** Quick create (draft) or edit (period) dialog for maintenance / block periods; rental leads to the rental form. */
export function PeriodDialog({ draft, period, onClose }: { draft?: PeriodDraft | null; period?: Period | null; onClose: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const navigate = useNavigate();
  const invalidate = useInvalidateSchedule();
  const guard = useConflictGuard();
  const open = !!(draft || period);
  const editing = !!period;

  const canRental = can("rentals", "edit");
  const canPeriod = can("calendar", "edit");
  const kinds: Kind[] = [...(canRental && !editing ? (["rental"] as Kind[]) : []), ...(canPeriod ? (["maintenance", "block"] as Kind[]) : [])];

  const [kind, setKind] = useState<Kind>("maintenance");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    const src = period ?? draft;
    if (!src) return;
    setStart(toLocalInput(src.startAt));
    setEnd(toLocalInput(src.endAt));
    setTitle(period?.title ?? "");
    setNotes(period?.notes ?? "");
    setKind(period ? (period.kind as Kind) : kinds[0] ?? "maintenance");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, draft]);

  const trailerId = period?.trailerId ?? draft?.trailerId ?? "";
  const unit = period?.trailerUnitNumber ?? draft?.unit ?? "";
  const invalid = !start || !end || fromLocalInput(end) <= fromLocalInput(start);

  const submit = () => {
    if (invalid) return toast.error(t("cal.quick.invalidRange"));
    if (kind === "rental") {
      const q = new URLSearchParams({ trailerId, start: fromLocalInput(start), end: fromLocalInput(end) });
      onClose();
      navigate(`/rentals/new?${q.toString()}`);
      return;
    }
    const body = { trailerId, kind, startAt: fromLocalInput(start), endAt: fromLocalInput(end), title, notes };
    void guard.run(
      (force) => (period ? api.periods.update(period.id, { ...body, force }) : api.periods.create({ ...body, force })),
      () => {
        toast.success(period ? t("cal.panel.updated") : t("cal.quick.created"));
        invalidate();
        onClose();
      },
    );
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? t("cal.panel.editPeriod") : t("cal.quick.title")} · {unit}</DialogTitle>
            <DialogDescription className="sr-only">{unit}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            {!editing && kinds.length > 1 ? (
              <div role="radiogroup" aria-label={t("cal.quick.type")} className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                {kinds.map((k) => (
                  <button
                    key={k} type="button" role="radio" aria-checked={kind === k}
                    onClick={() => setKind(k)}
                    className={cn("rounded-md px-2 py-1.5 text-sm", kind === k ? "bg-card font-medium shadow-xs" : "text-muted-foreground hover:text-foreground")}
                  >
                    {t(`cal.quick.${k}`)}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={t("cal.quick.start")}><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label={t("cal.quick.end")}><Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </div>
            {kind !== "rental" ? (
              <>
                <Field label={t("cal.quick.titleField")}><Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
                <Field label={t("cal.quick.notes")}><Textarea rows={3} value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} /></Field>
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
            <Button onClick={submit} disabled={guard.busy || kinds.length === 0}>
              {kind === "rental" ? t("cal.quick.goRental") : editing ? t("cal.panel.savePeriod") : t("cal.quick.create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {guard.dialog}
    </>
  );
}
