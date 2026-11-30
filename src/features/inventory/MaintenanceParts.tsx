import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { formatDate, formatMoney, formatNumber, fromLocalInput, todayKey } from "@/lib/format";
import { MAINTENANCE_DUE_TYPES, type MaintenanceDue, type MaintenanceDueStatus, type MaintenanceRecord } from "@/lib/types";
import { useCan } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ALL, ConfirmDialog, EmptyState, Field, FormDialog, Panel, Pill, QueryBoundary, SimpleSelect, TableWrap,
  isInt, isNum, numOrNull, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "./shared";

type DueRow = MaintenanceDue & { trailerUnitNumber?: string; overdue?: boolean };

const typeLabel = (t: (k: string) => string, type: string) => {
  const k = `inv.maint.dueTypes.${type}`;
  const v = t(k);
  return v === k ? type : v;
};

/** Due items + history, either fleet-wide or for a single trailer. */
export function MaintenanceSection({ trailerId }: { trailerId?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const canEdit = can("maintenance", "edit");
  const canDelete = can("maintenance", "delete");
  const [status, setStatus] = useState<string>(trailerId ? ALL : "open");

  const due = useQuery({
    queryKey: ["maint-due", trailerId ?? null, status],
    queryFn: () => api.maintenanceDue.list({ trailerId, status: status === ALL ? undefined : (status as MaintenanceDueStatus) }),
  });
  const records = useQuery({ queryKey: ["maint-records", trailerId ?? null], queryFn: () => api.maintenanceRecords.list(trailerId) });
  const trailers = useQuery({
    queryKey: ["trailers", "all-names"], queryFn: () => api.trailers.list({ archived: "all" }), enabled: !trailerId && can("trailers", "view"),
  });
  const unitOf = (id: string) => trailers.data?.find((x) => x.id === id)?.unitNumber ?? id.slice(0, 8);

  const completing = useDisclosure<DueRow>();
  const addingDue = useDisclosure();
  const addingRecord = useDisclosure();
  const delDue = useDisclosure<DueRow>();
  const delRecord = useDisclosure<MaintenanceRecord>();

  const inv = [["maint-due"], ["maint-records"], ["trailer"], ["dashboard"], ["trailers"]];
  const removeDue = useMutate((id: string) => api.maintenanceDue.remove(id), { invalidate: inv, success: t("common.deleted"), onSuccess: () => delDue.hide() });
  const removeRecord = useMutate((id: string) => api.maintenanceRecords.remove(id), { invalidate: inv, success: t("common.deleted"), onSuccess: () => delRecord.hide() });

  const sorted = (records.data ?? []).slice().sort((a, b) => b.performedAt.localeCompare(a.performedAt)).slice(0, trailerId ? 100 : 50);

  return (
    <div className="space-y-5">
      <Panel
        title={t("inv.maint.due")}
        actions={
          <>
            <SimpleSelect
              className="h-8 w-40" value={status} onChange={setStatus}
              options={[
                { value: ALL, label: t("inv.maint.allDue") }, { value: "open", label: t("inv.maint.open") },
                { value: "overdue", label: t("inv.maint.overdue") }, { value: "completed", label: t("inv.maint.completed") },
              ]}
            />
            {canEdit && <Button size="sm" onClick={() => addingDue.show()}><Plus />{t("inv.maint.addDue")}</Button>}
          </>
        }
      >
        <QueryBoundary query={due}>
          {(rows0) => {
            const rows = rows0 as DueRow[];
            return rows.length === 0 ? <EmptyState text={t("inv.maint.emptyDue")} /> : (
              <TableWrap>
                <table className={tableCls}>
                  <thead className="bg-secondary/50">
                    <tr>
                      {!trailerId && <th className={thCls}>{t("inv.maint.trailer")}</th>}
                      <th className={thCls}>{t("inv.maint.dueType")}</th>
                      <th className={thCls}>{t("inv.maint.dueTitle")}</th>
                      <th className={thCls}>{t("inv.maint.dueDate")}</th>
                      <th className={thCls}>{t("inv.maint.dueHours")}</th>
                      <th className={thCls}>{t("inv.trailers.status")}</th>
                      <th className={thCls} />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className={trCls}>
                        {!trailerId && (
                          <td className={`${tdCls} font-medium`}>
                            <Link to={`/inventory/${r.trailerId}`} className="hover:underline">{r.trailerUnitNumber ?? unitOf(r.trailerId)}</Link>
                          </td>
                        )}
                        <td className={tdCls}>{typeLabel(t, r.type)}</td>
                        <td className={tdCls}>{r.title || t("inv.common.dash")}</td>
                        <td className={tdCls}>{r.dueDate ? formatDate(r.dueDate) : t("inv.common.dash")}</td>
                        <td className={tdCls}>{r.dueEngineHours == null ? t("inv.common.dash") : `${formatNumber(r.dueEngineHours)} h`}</td>
                        <td className={tdCls}>
                          {r.completedAt ? <Pill tone="ok">{t("inv.maint.completed")} {formatDate(r.completedAt)}</Pill>
                            : r.overdue ? <Pill tone="danger">{t("inv.maint.overdue")}</Pill> : <Pill tone="info">{t("inv.maint.open")}</Pill>}
                        </td>
                        <td className={`${tdCls} whitespace-nowrap text-right`}>
                          {canEdit && !r.completedAt && (
                            <Button size="xs" variant="outline" onClick={() => completing.show(r)}><Check />{t("inv.maint.complete")}</Button>
                          )}
                          {canDelete && (
                            <Button size="icon-xs" variant="ghost" className="ml-1" aria-label={t("common.delete")} onClick={() => delDue.show(r)}><Trash2 /></Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            );
          }}
        </QueryBoundary>
      </Panel>

      <Panel
        title={trailerId ? t("inv.maint.records") : t("inv.maint.recent")}
        actions={canEdit && <Button size="sm" onClick={() => addingRecord.show()}><Plus />{t("inv.maint.addRecord")}</Button>}
      >
        <QueryBoundary query={records}>
          {() => sorted.length === 0 ? <EmptyState text={t("inv.maint.emptyRecords")} /> : (
            <TableWrap>
              <table className={tableCls}>
                <thead className="bg-secondary/50">
                  <tr>
                    <th className={thCls}>{t("inv.maint.performedAt")}</th>
                    {!trailerId && <th className={thCls}>{t("inv.maint.trailer")}</th>}
                    <th className={thCls}>{t("inv.maint.type")}</th>
                    <th className={thCls}>{t("inv.maint.description")}</th>
                    <th className={thCls}>{t("inv.maint.performedBy")}</th>
                    <th className={`${thCls} text-right`}>{t("inv.maint.engineHours")}</th>
                    <th className={`${thCls} text-right`}>{t("inv.maint.cost")}</th>
                    <th className={thCls} />
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((r) => (
                    <tr key={r.id} className={trCls}>
                      <td className={`${tdCls} whitespace-nowrap`}>{formatDate(r.performedAt)}</td>
                      {!trailerId && <td className={`${tdCls} font-medium`}><Link to={`/inventory/${r.trailerId}`} className="hover:underline">{unitOf(r.trailerId)}</Link></td>}
                      <td className={tdCls}>{typeLabel(t, r.type)}</td>
                      <td className={tdCls}>{r.description || t("inv.common.dash")}</td>
                      <td className={tdCls}>{r.performedBy || t("inv.common.dash")}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.engineHours == null ? t("inv.common.dash") : formatNumber(r.engineHours)}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.cost == null ? t("inv.common.dash") : formatMoney(Number(r.cost))}</td>
                      <td className={`${tdCls} text-right`}>
                        {canDelete && <Button size="icon-xs" variant="ghost" aria-label={t("common.delete")} onClick={() => delRecord.show(r)}><Trash2 /></Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </QueryBoundary>
      </Panel>

      {completing.value && <CompleteDialog row={completing.value} onClose={completing.hide} invalidate={inv} />}
      {addingDue.open && <AddDueDialog trailerId={trailerId} trailers={trailers.data?.map((x) => ({ id: x.id, label: x.unitNumber })) ?? []} onClose={addingDue.hide} invalidate={inv} />}
      {addingRecord.open && <AddRecordDialog trailerId={trailerId} trailers={trailers.data?.map((x) => ({ id: x.id, label: x.unitNumber })) ?? []} onClose={addingRecord.hide} invalidate={inv} />}

      <ConfirmDialog
        open={delDue.open} onOpenChange={(o) => !o && delDue.hide()} title={t("inv.maint.deleteDueTitle")} description={t("inv.maint.deleteDueText")}
        pending={removeDue.isPending} onConfirm={() => delDue.value && removeDue.mutate(delDue.value.id)}
      />
      <ConfirmDialog
        open={delRecord.open} onOpenChange={(o) => !o && delRecord.hide()} title={t("inv.maint.deleteRecordTitle")} description={t("inv.maint.deleteRecordText")}
        pending={removeRecord.isPending} onConfirm={() => delRecord.value && removeRecord.mutate(delRecord.value.id)}
      />
    </div>
  );
}

type QK = string[][];

function CompleteDialog({ row, onClose, invalidate }: { row: DueRow; onClose: () => void; invalidate: QK }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(todayKey());
  const [createRecord, setCreateRecord] = useState(true);
  const [hours, setHours] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useMutate(
    () => api.maintenanceDue.complete(row.id, {
      completedAt: fromLocalInput(`${date}T12:00`), createRecord,
      ...(createRecord && hours.trim() ? { engineHours: Number(hours) } : {}),
    } as never),
    { invalidate, success: t("inv.maint.completedToast"), onSuccess: onClose },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={t("inv.maint.completeTitle")}
      description={`${row.trailerUnitNumber ?? ""} ${row.title || typeLabel(t, row.type)}`.trim()}
      pending={m.isPending} submitLabel={t("inv.maint.complete")}
      onSubmit={() => {
        if (!date) return setErr(t("inv.common.required"));
        if (hours.trim() && (!isInt(hours) || Number(hours) < 0)) return setErr(t("inv.trailers.hoursInvalid"));
        setErr(null);
        m.mutate();
      }}
    >
      <Field label={t("inv.maint.completedAt")} htmlFor="cd" error={err}><Input id="cd" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <div className="flex items-center gap-2">
        <Checkbox id="cr" checked={createRecord} onCheckedChange={(v) => setCreateRecord(v === true)} />
        <Label htmlFor="cr">{t("inv.maint.createRecord")}</Label>
      </div>
      {createRecord && (
        <Field label={t("inv.maint.engineHours")} htmlFor="ch" hint={t("inv.common.optional")}>
          <Input id="ch" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} />
        </Field>
      )}
    </FormDialog>
  );
}

function TrailerPick({ value, onChange, trailers, error }: { value: string; onChange: (v: string) => void; trailers: { id: string; label: string }[]; error?: string | null }) {
  const { t } = useTranslation();
  return (
    <Field label={t("inv.maint.trailer")} error={error}>
      <SimpleSelect value={value} onChange={onChange} options={trailers.map((x) => ({ value: x.id, label: x.label }))} />
    </Field>
  );
}

function AddDueDialog({ trailerId, trailers, onClose, invalidate }: { trailerId?: string; trailers: { id: string; label: string }[]; onClose: () => void; invalidate: QK }) {
  const { t } = useTranslation();
  const [tid, setTid] = useState(trailerId ?? "");
  const [type, setType] = useState<string>("annual_inspection_saaq");
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [hours, setHours] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutate(
    () => api.maintenanceDue.create({
      trailerId: tid, type: type as never, title: title.trim(), dueDate: dueDate || null, dueEngineHours: numOrNull(hours),
    }),
    { invalidate, success: t("common.saved"), onSuccess: onClose },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={t("inv.maint.addDue")} pending={m.isPending}
      onSubmit={() => {
        const e: Record<string, string> = {};
        if (!tid) e.tid = t("inv.common.required");
        if (!dueDate && !hours.trim()) e.dueDate = t("inv.common.required");
        if (hours.trim() && (!isInt(hours) || Number(hours) < 0)) e.hours = t("inv.trailers.hoursInvalid");
        setErrs(e);
        if (!Object.keys(e).length) m.mutate();
      }}
    >
      {!trailerId && <TrailerPick value={tid} onChange={setTid} trailers={trailers} error={errs.tid} />}
      <Field label={t("inv.maint.dueType")}>
        <SimpleSelect value={type} onChange={setType} options={MAINTENANCE_DUE_TYPES.map((k) => ({ value: k, label: t(`inv.maint.dueTypes.${k}`) }))} />
      </Field>
      <Field label={t("inv.maint.dueTitle")} htmlFor="dt"><Input id="dt" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("inv.maint.dueDate")} htmlFor="dd" error={errs.dueDate}><Input id="dd" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
        <Field label={t("inv.maint.dueHours")} htmlFor="dh" error={errs.hours}><Input id="dh" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
      </div>
    </FormDialog>
  );
}

function AddRecordDialog({ trailerId, trailers, onClose, invalidate }: { trailerId?: string; trailers: { id: string; label: string }[]; onClose: () => void; invalidate: QK }) {
  const { t } = useTranslation();
  const [tid, setTid] = useState(trailerId ?? "");
  const [date, setDate] = useState(todayKey());
  const [type, setType] = useState<string>("other");
  const [description, setDescription] = useState("");
  const [cost, setCost] = useState("");
  const [hours, setHours] = useState("");
  const [by, setBy] = useState("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const m = useMutate(
    () => api.maintenanceRecords.create({
      trailerId: tid, performedAt: date, type, description: description.trim(), cost: numOrNull(cost), engineHours: numOrNull(hours), performedBy: by.trim(),
    }),
    { invalidate, success: t("common.saved"), onSuccess: onClose },
  );
  return (
    <FormDialog
      open onOpenChange={(o) => !o && onClose()} title={t("inv.maint.addRecord")} pending={m.isPending} wide
      onSubmit={() => {
        const e: Record<string, string> = {};
        if (!tid) e.tid = t("inv.common.required");
        if (!date) e.date = t("inv.common.required");
        if (!isNum(cost) || Number(cost) < 0) e.cost = t("inv.maint.costInvalid");
        if (hours.trim() && (!isInt(hours) || Number(hours) < 0)) e.hours = t("inv.trailers.hoursInvalid");
        setErrs(e);
        if (!Object.keys(e).length) m.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {!trailerId && <TrailerPick value={tid} onChange={setTid} trailers={trailers} error={errs.tid} />}
        <Field label={t("inv.maint.performedAt")} htmlFor="rd" error={errs.date}><Input id="rd" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={t("inv.maint.type")}>
          <SimpleSelect value={type} onChange={setType} options={MAINTENANCE_DUE_TYPES.map((k) => ({ value: k, label: t(`inv.maint.dueTypes.${k}`) }))} />
        </Field>
        <Field label={t("inv.maint.performedBy")} htmlFor="rp"><Input id="rp" value={by} onChange={(e) => setBy(e.target.value)} maxLength={200} /></Field>
        <Field label={t("inv.maint.cost")} htmlFor="rc" error={errs.cost}><Input id="rc" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
        <Field label={t("inv.maint.engineHours")} htmlFor="rh" error={errs.hours}><Input id="rh" inputMode="numeric" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
      </div>
      <Field label={t("inv.maint.description")} htmlFor="rde">
        <Input id="rde" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
