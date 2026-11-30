import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { Customer, CustomerInput } from "@/lib/types";
import { Can } from "@/components/Can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ConfirmDialog, EmptyState, Field, PageHeader, Panel, Pill, QueryBoundary, TableWrap, str,
  tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";
import { CustomerHistory, InsuranceBlock } from "./CustomerExtras";

export function CustomersListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const q = useQuery({ queryKey: ["customers", search], queryFn: () => api.customers.list(search || undefined) });
  const dash = t("inv.common.dash");
  return (
    <>
      <PageHeader
        title={t("pages.customers")}
        actions={<Can module="customers" action="edit"><Button asChild><Link to="/customers/new"><Plus />{t("inv.customers.newTitle")}</Link></Button></Can>}
      />
      <form className="relative mb-4 max-w-md" onSubmit={(e) => { e.preventDefault(); setSearch(input.trim()); }}>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-9" value={input} placeholder={t("inv.customers.searchPh")} aria-label={t("common.search")}
          onChange={(e) => setInput(e.target.value)} onBlur={() => setSearch(input.trim())}
        />
      </form>
      <QueryBoundary query={q} rows={6}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("inv.customers.empty")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.customers.company")}</th>
                  <th className={thCls}>{t("inv.customers.contact")}</th>
                  <th className={thCls}>{t("inv.customers.phone")}</th>
                  <th className={`${thCls} hidden md:table-cell`}>{t("inv.customers.email")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className={`${trCls} cursor-pointer hover:bg-accent/60`} onClick={() => navigate(`/customers/${c.id}`)}>
                    <td className={`${tdCls} font-medium`}><Link to={`/customers/${c.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{c.company}</Link></td>
                    <td className={tdCls}>{c.contactName || dash}</td>
                    <td className={tdCls}>{c.phone || dash}</td>
                    <td className={`${tdCls} hidden md:table-cell`}>{c.email || dash}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </>
  );
}

interface FormState { company: string; contactName: string; phone: string; email: string; address: string; notes: string }

function CustomerForm({ customer }: { customer?: Customer }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const can = useCan();
  const readOnly = !can("customers", "edit");
  const [f, setF] = useState<FormState>({
    company: customer?.company ?? "", contactName: str(customer?.contactName), phone: str(customer?.phone),
    email: str(customer?.email), address: str(customer?.address), notes: str(customer?.notes),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof FormState, v: string) => setF((s) => ({ ...s, [k]: v }));
  const del = useDisclosure();
  const inv = [["customers"], ["customer"]];
  const save = useMutate(
    (i: CustomerInput) => (customer ? api.customers.update(customer.id, i) : api.customers.create(i)),
    { invalidate: inv, success: t("common.saved"), onSuccess: (r) => navigate(`/customers/${r.id}`) },
  );
  const remove = useMutate(() => api.customers.remove(customer!.id), {
    invalidate: inv, success: t("common.deleted"), onSuccess: () => navigate("/customers", { replace: true }),
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.company.trim()) e.company = t("inv.common.required");
    if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = t("inv.customers.emailInvalid");
    setErrors(e);
    if (Object.keys(e).length) return;
    save.mutate({ company: f.company.trim(), contactName: f.contactName.trim(), phone: f.phone.trim(), email: f.email.trim(), address: f.address, notes: f.notes });
  };
  return (
    <>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <Panel>
          <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
            <Field label={`${t("inv.customers.company")} *`} error={errors.company} htmlFor="cc" className="sm:col-span-2">
              <Input id="cc" value={f.company} onChange={(e) => set("company", e.target.value)} maxLength={200} />
            </Field>
            <Field label={t("inv.customers.contact")} htmlFor="cn"><Input id="cn" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} /></Field>
            <Field label={t("inv.customers.phone")} htmlFor="cp"><Input id="cp" type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label={t("inv.customers.email")} error={errors.email} htmlFor="ce" className="sm:col-span-2"><Input id="ce" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
            <Field label={t("inv.customers.address")} htmlFor="ca" className="sm:col-span-2"><Textarea id="ca" rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
            <Field label={t("inv.customers.notes")} htmlFor="cno" className="sm:col-span-2"><Textarea id="cno" rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
          </fieldset>
        </Panel>
        {!readOnly && (
          <div className="flex justify-between gap-2">
            <div>
              {customer && can("customers", "delete") && (
                <Button type="button" variant="destructive" onClick={() => del.show()}><Trash2 />{t("common.delete")}</Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => navigate("/customers")}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={save.isPending}>{t("common.save")}</Button>
            </div>
          </div>
        )}
      </form>
      <ConfirmDialog
        open={del.open} onOpenChange={(o) => !o && del.hide()} title={t("inv.customers.deleteTitle")}
        description={t("inv.customers.deleteText", { name: customer?.company ?? "" })} pending={remove.isPending} onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function CustomerRentals({ customerId }: { customerId: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["customer-rentals", customerId], queryFn: () => api.rentals.list({ customerId }) });
  return (
    <Panel title={t("inv.customers.rentals")}>
      <QueryBoundary query={q}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("inv.customers.noRentals")} /> : (
          <TableWrap>
            <table className={tableCls}>
              <thead className="bg-secondary/50">
                <tr>
                  <th className={thCls}>{t("inv.customers.trailer")}</th>
                  <th className={thCls}>{t("inv.customers.period")}</th>
                  <th className={thCls}>{t("inv.customers.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice().sort((a, b) => b.startAt.localeCompare(a.startAt)).map((r) => (
                  <tr key={r.id} className={trCls}>
                    <td className={`${tdCls} font-medium`}><Link to={`/rentals/${r.id}`} className="hover:underline">{r.trailerUnitNumber ?? r.trailerId.slice(0, 8)}</Link></td>
                    <td className={tdCls}>{formatDateTime(r.startAt)} → {formatDateTime(r.endAt)}</td>
                    <td className={tdCls}>
                      <Pill tone={r.status === "cancelled" ? "muted" : r.status === "closed" ? "ok" : "info"}>{t(`inv.customers.rentalStatus.${r.status}`)}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </QueryBoundary>
    </Panel>
  );
}

export function CustomerNewPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("inv.customers.newTitle")} backTo="/customers" />
      <CustomerForm />
    </>
  );
}

export function CustomerDetailPage() {
  const { id = "" } = useParams();
  const can = useCan();
  const q = useQuery({ queryKey: ["customer", id], queryFn: () => api.customers.get(id) });
  return (
    <QueryBoundary query={q}>
      {(c) => (
        <>
          <PageHeader title={c.company} backTo="/customers" />
          <div className="space-y-5">
            <CustomerForm key={c.id} customer={c} />
            <InsuranceBlock key={`ins-${c.id}-${c.insuranceFile?.id ?? ""}`} customer={c} />
            {can("rentals", "view") && <CustomerHistory customerId={c.id} />}
            {can("rentals", "view") && <CustomerRentals customerId={c.id} />}
          </div>
        </>
      )}
    </QueryBoundary>
  );
}
