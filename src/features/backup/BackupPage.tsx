import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, TriangleAlert, Upload } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader, Panel, QueryBoundary, TableWrap, tableCls, tdCls, thCls, trCls } from "../inventory/shared";
import "./i18n";

interface Info { schemaVersion: string; confirmText: string; maxMb: number; backups: { name: string; size: number; createdAt: string }[] }
interface ImportResult { counts: Record<string, number>; autoBackup: string; uploadsRestored: number }
interface Parsed { exportedAt: string; schemaVersion: string; counts: Record<string, number> }

async function json<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(res.status, d.error ?? res.statusText, d.code, data);
  }
  return data as T;
}
const fetchInfo = () => fetch("/api/admin/backup/info", { credentials: "same-origin" }).then((r) => json<Info>(r));
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} Mo`;

function ExportCard() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/backup/export", { credentials: "same-origin" });
      if (!res.ok) await json(res);
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "arctic-cargo.json";
      a.click();
      URL.revokeObjectURL(a.href);
      toast.success(t("backup.exported"));
    } catch (e) {
      toast.error(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t("backup.exportTitle")}>
      <p className="mb-3 max-w-prose text-sm text-muted-foreground">{t("backup.exportText")}</p>
      <Button onClick={run} disabled={busy}><Download aria-hidden="true" />{busy ? t("backup.exporting") : t("backup.exportBtn")}</Button>
    </Panel>
  );
}

function ImportCard({ info }: { info: Info }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [problem, setProblem] = useState("");
  const [confirm, setConfirm] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);

  const pick = async (f: File | undefined) => {
    setFile(null); setParsed(null); setProblem(""); setConfirm(""); setResult(null);
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text()) as { format?: string; version?: number; schemaVersion?: string; exportedAt?: string; tables?: Record<string, unknown[]> };
      if (raw?.format !== "arctic-cargo-backup" || !raw.tables || typeof raw.tables !== "object") return setProblem(t("backup.invalidFile"));
      if (raw.version !== 1) return setProblem(t("backup.badVersion"));
      if (raw.schemaVersion !== info.schemaVersion) return setProblem(t("backup.schemaMismatch", { file: String(raw.schemaVersion), server: info.schemaVersion }));
      setFile(f);
      setParsed({
        exportedAt: String(raw.exportedAt ?? ""), schemaVersion: raw.schemaVersion,
        counts: Object.fromEntries(Object.entries(raw.tables).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0])),
      });
    } catch {
      setProblem(t("backup.invalidFile"));
    }
  };

  const run = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("confirm", confirm);
      form.append("file", file as File);
      return json<ImportResult>(await fetch("/api/admin/backup/import", { method: "POST", body: form, credentials: "same-origin" }));
    },
    onSuccess: (r) => {
      setResult(r); setFile(null); setParsed(null); setConfirm("");
      if (input.current) input.current.value = "";
      toast.success(t("backup.done"));
      void qc.invalidateQueries();
    },
    onError: (e) => toast.error(errorMessage(e, t)),
  });

  const total = parsed ? Object.values(parsed.counts).reduce((a, b) => a + b, 0) : 0;
  return (
    <Panel title={t("backup.importTitle")}>
      <p className="mb-3 max-w-prose text-sm text-muted-foreground">{t("backup.importText")}</p>
      <div className="grid max-w-md gap-1.5">
        <Label htmlFor="backup-file">{t("backup.fileLabel")}</Label>
        <Input id="backup-file" ref={input} type="file" accept="application/json,.json" onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-destructive">{problem}</p>}

      {parsed && (
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("backup.preview")}</h3>
            <p className="mb-2 text-sm text-muted-foreground">{t("backup.exportedAt")} {formatDateTime(parsed.exportedAt)} · {t("backup.schema")} {parsed.schemaVersion}</p>
            <TableWrap>
              <table className={tableCls}>
                <thead><tr><th className={thCls}>{t("backup.table")}</th><th className={`${thCls} text-right`}>{t("backup.rows")}</th></tr></thead>
                <tbody>
                  {Object.entries(parsed.counts).map(([k, n]) => (
                    <tr key={k} className={trCls}><td className={tdCls}>{t(`backup.tables.${k}`, { defaultValue: k })}</td><td className={`${tdCls} text-right tabular-nums`}>{n}</td></tr>
                  ))}
                  <tr className={trCls}><td className={`${tdCls} font-semibold`}>{t("backup.total")}</td><td className={`${tdCls} text-right font-semibold tabular-nums`}>{total}</td></tr>
                </tbody>
              </table>
            </TableWrap>
          </div>
          <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><p>{t("backup.warning")}</p>
          </div>
          <div className="grid max-w-xs gap-1.5">
            <Label htmlFor="backup-confirm">{t("backup.confirmLabel", { word: info.confirmText })}</Label>
            <Input id="backup-confirm" value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <Button variant="destructive" disabled={confirm !== info.confirmText || run.isPending} onClick={() => run.mutate()}>
            <Upload aria-hidden="true" />{run.isPending ? t("backup.importing") : t("backup.importBtn")}
          </Button>
        </div>
      )}

      {result && (
        <div role="status" className="mt-4 space-y-2">
          <h3 className="text-sm font-semibold">{t("backup.done")}</h3>
          <p className="text-sm text-muted-foreground">{t("backup.doneText", { name: result.autoBackup, files: result.uploadsRestored })}</p>
          <ul className="grid gap-x-6 text-sm sm:grid-cols-2">
            {Object.entries(result.counts).map(([k, n]) => (
              <li key={k} className="flex justify-between gap-2 border-b py-1"><span>{t(`backup.tables.${k}`, { defaultValue: k })}</span><span className="tabular-nums">{n}</span></li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function BackupsList({ backups }: { backups: Info["backups"] }) {
  const { t } = useTranslation();
  return (
    <Panel title={t("backup.backupsTitle")}>
      <p className="mb-3 text-sm text-muted-foreground">{t("backup.backupsHelp")}</p>
      {backups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("backup.backupsEmpty")}</p>
      ) : (
        <TableWrap>
          <table className={tableCls}>
            <thead><tr><th className={thCls}>{t("backup.created")}</th><th className={thCls}>{t("backup.file")}</th><th className={`${thCls} text-right`}>{t("backup.size")}</th><th className={thCls} /></tr></thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.name} className={trCls}>
                  <td className={tdCls}>{formatDateTime(b.createdAt)}</td>
                  <td className={`${tdCls} font-mono text-xs`}>{b.name}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{mb(b.size)}</td>
                  <td className={`${tdCls} text-right`}>
                    <Button asChild variant="outline" size="sm"><a href={`/api/admin/backup/backups/${encodeURIComponent(b.name)}`} download><Download aria-hidden="true" />{t("backup.download")}</a></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Panel>
  );
}

export default function BackupPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["backup-info"], queryFn: fetchInfo });
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title={t("backup.title")} subtitle={t("backup.subtitle")} />
      <ExportCard />
      <QueryBoundary query={q}>{(info) => (<><ImportCard info={info} /><BackupsList backups={info.backups} /></>)}</QueryBoundary>
    </div>
  );
}
