import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, Inbox } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { todayKey } from "@/lib/format";
import type { TrailerStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import "./i18n";

// ---------- small helpers ----------
export const str = (v: string | null | undefined) => v ?? "";
export const numStr = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
export const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
export const isNum = (v: string) => v.trim() === "" || Number.isFinite(Number(v));
export const isInt = (v: string) => v.trim() === "" || Number.isInteger(Number(v));

export function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "expired" | "soon" (within 60 days) | null for a YYYY-MM-DD expiry date. */
export function expiryState(expiresAt: string | null | undefined): "expired" | "soon" | null {
  if (!expiresAt) return null;
  const today = todayKey();
  if (expiresAt < today) return "expired";
  if (expiresAt <= addDaysKey(today, 60)) return "soon";
  return null;
}

export const tableCls = "w-full text-sm";
export const thCls = "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap";
export const tdCls = "px-3 py-2.5 align-middle";
export const trCls = "border-t border-border";

// ---------- status badge ----------
const STATUS_CLS: Record<TrailerStatus, string> = {
  available: "bg-success/10 text-success border-success/30",
  rented: "bg-primary/15 text-brand-deep border-primary/50",
  maintenance: "bg-warning/10 text-[#8a5605] border-warning/40",
  out_of_service: "bg-destructive/10 text-destructive border-destructive/30",
};

export function StatusBadge({ status }: { status: TrailerStatus }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn("font-medium", STATUS_CLS[status])}>{t(`inv.status.${status}`)}</Badge>;
}

export function Pill({ tone, children }: { tone: "danger" | "warning" | "ok" | "info" | "muted"; children: ReactNode }) {
  const cls = {
    danger: "bg-destructive/10 text-destructive border-destructive/30",
    warning: "bg-warning/10 text-[#8a5605] border-warning/40",
    ok: "bg-success/10 text-success border-success/30",
    info: "bg-primary/15 text-brand-deep border-primary/50",
    muted: "bg-muted text-muted-foreground border-border",
  }[tone];
  return <Badge variant="outline" className={cn("font-medium", cls)}>{children}</Badge>;
}

// ---------- layout ----------
export function PageHeader({ title, subtitle, actions, backTo }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; backTo?: string }) {
  const { t } = useTranslation();
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-4">
      <div className="min-w-0">
        {backTo && (
          <Link to={backTo} className="mb-1.5 inline-flex min-h-6 items-center gap-1 text-xs font-medium text-brand-deep hover:text-navy hover:underline">
            <ArrowLeft className="size-3.5" />{t("common.back")}
          </Link>
        )}
        <h1 className="shard-bar truncate pb-0.5 text-2xl">{title}</h1>
        {subtitle && <div className="mt-3 text-sm text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border bg-card text-card-foreground shadow-card", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
          <h2 className="text-sm">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto rounded-lg border bg-card shadow-card">{children}</div>;
}

export function EmptyState({ text, children }: { text?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-brand-deep"><Inbox className="size-6" aria-hidden="true" /></span>
      <p>{text ?? t("inv.common.empty")}</p>
      {children}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center text-sm">
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10"><AlertCircle className="size-6 text-destructive" aria-hidden="true" /></span>
      <p className="font-medium text-destructive">{errorMessage(error, t)}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>{t("common.retry")}</Button>}
    </div>
  );
}

export function LoadingState({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" role="status">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  );
}

interface QueryLike<T> { isLoading: boolean; isError: boolean; error: unknown; data: T | undefined; refetch: () => unknown }

/** Handles loading / error for a query, then renders children(data). */
export function QueryBoundary<T>({ query, children, rows }: { query: QueryLike<T>; children: (data: T) => ReactNode; rows?: number }) {
  if (query.isLoading) return <LoadingState rows={rows} />;
  if (query.isError || query.data === undefined) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children(query.data)}</>;
}

// ---------- forms ----------
export function Field({ label, error, hint, children, className, htmlFor }: {
  label: ReactNode; error?: string | null; hint?: ReactNode; children: ReactNode; className?: string; htmlFor?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function SimpleSelect({ value, onChange, options, placeholder, className, id, disabled }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[];
  placeholder?: string; className?: string; id?: string; disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className={cn("w-full", className)}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export const NONE = "__none__";
export const ALL = "__all__";

// ---------- dialogs ----------
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, onConfirm, pending, destructive = true }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; confirmLabel?: string;
  onConfirm: () => void; pending?: boolean; destructive?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>{t("common.cancel")}</Button>
          <Button variant={destructive ? "destructive" : "default"} onClick={onConfirm} disabled={pending}>{confirmLabel ?? t("common.delete")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FormDialog({ open, onOpenChange, title, description, onSubmit, pending, submitLabel, children, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode;
  onSubmit: () => void; pending?: boolean; submitLabel?: string; children: ReactNode; wide?: boolean;
}) {
  const { t } = useTranslation();
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("max-h-[90vh] overflow-y-auto", wide && "sm:max-w-2xl")}>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={pending}>{submitLabel ?? t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- mutations ----------
/** Mutation with error toast, optional success toast and query invalidation. */
export function useMutate<A, R>(fn: (arg: A) => Promise<R>, opts: {
  invalidate?: QueryKey[]; success?: string; onSuccess?: (r: R, arg: A) => void;
} = {}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r, arg) => {
      if (opts.invalidate) await Promise.all(opts.invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success) toast.success(opts.success);
      opts.onSuccess?.(r, arg);
    },
    onError: (e) => { toast.error(errorMessage(e, t)); },
  });
}

/** Boolean + setter for a dialog tied to an optional payload. */
export function useDisclosure<T = true>() {
  const [value, setValue] = useState<T | null>(null);
  return { value, open: value !== null, show: (v: T = true as T) => setValue(v), hide: () => setValue(null) };
}
