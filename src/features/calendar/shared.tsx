import { useCallback, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { useCan } from "@/lib/auth";
import type { Conflict, RentalStatus } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { STATUS_CLASS } from "./lib";
import "./i18n";

export const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(selectClass, className)} />;
}

export function Field({ label, children, className, hint }: { label: ReactNode; children: ReactNode; className?: string; hint?: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function RentalStatusBadge({ status }: { status: RentalStatus }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn("border", STATUS_CLASS[status])}>{t(`rental.status.${status}`)}</Badge>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border border-destructive/40 bg-card p-8 text-center">
      <AlertTriangle className="size-8 text-destructive" />
      <p>{message}</p>
      {onRetry ? <Button variant="outline" onClick={onRetry}>{t("common.retry")}</Button> : null}
    </div>
  );
}

/** Turnaround buffer (hours). Settings may be unreadable for some roles: fall back to the server default (24). */
export function useTurnaroundHours(): number {
  const { data } = useQuery({
    queryKey: ["settings", "turnaround"],
    queryFn: async () => {
      try {
        const s = await api.settings.get();
        const n = Number(s.turnaround_hours);
        return Number.isFinite(n) && n >= 0 ? n : 24;
      } catch {
        return 24;
      }
    },
    staleTime: 5 * 60_000,
  });
  return data ?? 24;
}

const KIND_KEY: Record<string, string> = { rental: "cal.kind.rental", maintenance: "cal.kind.maintenance", block: "cal.kind.block" };

export function ConflictList({ conflicts, className }: { conflicts: Conflict[]; className?: string }) {
  const { t } = useTranslation();
  return (
    <ul className={cn("flex flex-col gap-1.5", className)}>
      {conflicts.map((c) => (
        <li key={c.id} className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          <div className="font-medium">
            {t(KIND_KEY[c.kind] ?? "cal.kind.block")}
            {c.title ? ` · ${c.title}` : ""}
          </div>
          <div className="text-xs text-muted-foreground">{formatDateTime(c.startAt)} → {formatDateTime(c.endAt)}</div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Runs a write that may answer 409 with conflicts. On conflict, shows them and (with rentals.force_conflict)
 * offers to retry with force=true. Other errors become toasts.
 */
export function useConflictGuard() {
  const { t } = useTranslation();
  const can = useCan();
  const [state, setState] = useState<{ conflicts: Conflict[]; retry: () => Promise<void> } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async function run<T>(fn: (force: boolean) => Promise<T>, onDone?: (r: T) => void): Promise<void> {
      const attempt = async (force: boolean): Promise<void> => {
        try {
          const r = await fn(force);
          setState(null);
          onDone?.(r);
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && e.conflicts.length > 0) {
            setState({ conflicts: e.conflicts, retry: () => attempt(true) });
          } else {
            setState(null);
            toast.error(errorMessage(e, t));
          }
        }
      };
      setBusy(true);
      try {
        await attempt(false);
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  const canForce = can.flag("rentals.force_conflict");
  const dialog = (
    <Dialog open={!!state} onOpenChange={(o) => !o && setState(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><AlertTriangle className="size-5 text-warning" />{t("cal.conflict.title")}</DialogTitle>
          <DialogDescription>{t("cal.conflict.intro")}</DialogDescription>
        </DialogHeader>
        {state ? <ConflictList conflicts={state.conflicts} /> : null}
        {!canForce ? <p className="text-sm text-muted-foreground">{t("cal.conflict.noForce")}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setState(null)}>{t("cal.conflict.cancel")}</Button>
          {canForce && state ? (
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try { await state.retry(); } finally { setBusy(false); }
              }}
            >
              {t("cal.conflict.force")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { run, dialog, busy };
}

/** Confirmation dialog used before destructive actions. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, onConfirm, busy }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; confirmLabel: string; onConfirm: () => void; busy?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
