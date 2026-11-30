import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Trash2, Upload } from "lucide-react";
import { api, fileUrl } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import type { Customer, PaymentStatus } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ConfirmDialog, EmptyState, Field, Panel, Pill, QueryBoundary, TableWrap, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";
import "./i18n.pricing";

export function InsuranceBlock({ customer }: { customer: Customer }) {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("customers", "edit");
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [expiresAt, setExpiresAt] = useState(customer.insuranceExpiresAt ?? "");
  const [err, setErr] = useState<string | null>(null);
  const del = useDisclosure();
  const inv = [["customer"], ["customers"]];
  const upload = useMutate(() => api.customers.uploadInsurance(customer.id, file!, expiresAt || null), {
    invalidate: inv, success: t("inv.insurance.uploaded"), onSuccess: () => { setFile(null); if (input.current) input.current.value = ""; },
  });
  const remove = useMutate(() => api.customers.removeInsurance(customer.id), {
    invalidate: inv, success: t("inv.insurance.removed"), onSuccess: () => del.hide(),
  });
  const f = customer.insuranceFile;
  return (
    <Panel title={t("inv.insurance.title")}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {f ? (
            <>
              <Pill tone={customer.insuranceValid ? "ok" : "danger"}>{customer.insuranceValid ? t("inv.insurance.valid") : t("inv.insurance.expired")}</Pill>
              {customer.insuranceExpiresAt && <span>{t("inv.insurance.expiresAt")} {formatDate(customer.insuranceExpiresAt)}</span>}
              <a className="text-primary underline" target="_blank" rel="noreferrer" href={fileUrl(f.id)}>{f.originalName || t("inv.insurance.view")}</a>
              {canEdit && <Button variant="outline" size="sm" className="ml-auto" onClick={() => del.show()}><Trash2 />{t("inv.insurance.remove")}</Button>}
            </>
          ) : <Pill tone="muted">{t("inv.insurance.none")}</Pill>}
        </div>
        {canEdit && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => { e.preventDefault(); if (!file) return setErr(t("inv.insurance.pickFile")); setErr(null); upload.mutate(undefined); }}
          >
            <Field label={t("inv.insurance.file")} error={err} htmlFor="insf">
              <Input id="insf" ref={input} type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="max-w-72" />
            </Field>
            <Field label={t("inv.insurance.expiresAt")} htmlFor="inse">
              <Input id="inse" type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} className="w-44" />
            </Field>
            <Button type="submit" disabled={upload.isPending}><Upload />{f ? t("inv.insurance.replace") : t("inv.insurance.upload")}</Button>
          </form>
        )}
      </div>
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.insurance.removeTitle")}
        description={t("inv.insurance.removeText")} confirmLabel={t("inv.insurance.remove")} pending={remove.isPending} onConfirm={() => remove.mutate(undefined)}
      />
    </Panel>
  );
}

const PAY_TONE: Record<PaymentStatus, "muted" | "info" | "ok" | "danger"> = { unpaid: "muted", deposit_paid: "info", paid: "ok", overdue: "danger" };

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

export function CustomerHistory({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["customer-history", customerId], queryFn: () => api.customers.history(customerId) });
  return (
    <Panel title={t("inv.history.title")}>
      <QueryBoundary query={q} rows={3}>
        {(h) => (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat label={t("inv.history.count")} value={String(h.totals.count)} />
              <Stat label={t("inv.history.revenue")} value={formatMoney(h.totals.revenue)} />
              <Stat label={t("inv.history.outstanding")} value={formatMoney(h.totals.outstanding)} />
            </div>
            {h.rentals.length === 0 ? <EmptyState text={t("inv.history.empty")} /> : (
              <TableWrap>
                <table className={tableCls}>
                  <thead className="bg-secondary/50">
                    <tr>
                      <th className={thCls}>{t("inv.history.trailer")}</th>
                      <th className={thCls}>{t("inv.history.period")}</th>
                      <th className={thCls}>{t("inv.history.total")}</th>
                      <th className={thCls}>{t("inv.history.balance")}</th>
                      <th className={thCls}>{t("inv.history.payment")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {h.rentals.map((r) => (
                      <tr key={r.id} className={trCls}>
                        <td className={`${tdCls} font-medium`}><Link to={`/rentals/${r.id}`} className="hover:underline">{r.trailerUnitNumber}</Link></td>
                        <td className={tdCls}>{formatDateTime(r.startAt)} → {formatDateTime(r.endAt)}</td>
                        <td className={`${tdCls} tabular-nums`}>{formatMoney(r.total)}</td>
                        <td className={`${tdCls} tabular-nums`}>{formatMoney(r.balanceDue)}</td>
                        <td className={tdCls}><Pill tone={PAY_TONE[r.paymentStatus]}>{t(`inv.history.payStatus.${r.paymentStatus}`)}</Pill></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </div>
        )}
      </QueryBoundary>
    </Panel>
  );
}
