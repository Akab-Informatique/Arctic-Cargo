import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import {
  ConfirmDialog, EmptyState, PageHeader, Panel, Pill, QueryBoundary, TableWrap, tableCls, tdCls, thCls, trCls, useDisclosure, useMutate,
} from "@/features/inventory/shared";
import type { ClaudeConnection } from "@/lib/types";
import "./i18n.claude";

const TONE = { active: "ok", revoked: "muted", expired: "warning" } as const;

export function ConnectionsTable({ rows, showUser, queryKey }: { rows: ClaudeConnection[]; showUser?: boolean; queryKey: string[] }) {
  const { t } = useTranslation();
  const revoke = useDisclosure<ClaudeConnection>();
  const doRevoke = useMutate((id: string) => api.claude.revoke(id), { invalidate: [queryKey], success: t("claude.revoked"), onSuccess: () => revoke.hide() });
  const cols = [...(showUser ? ["user"] : []), "client", "created", "lastUsed", "expires", "status"];
  return (
    <>
      <TableWrap>
        <table className={tableCls}>
          <thead><tr>{cols.map((k) => <th key={k} className={thCls}>{t(`claude.cols.${k}`)}</th>)}<th className={thCls} /></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className={trCls}>
                {showUser && <td className={tdCls}><div className="font-medium">{c.userName}</div><div className="text-xs text-muted-foreground">{c.userEmail}</div></td>}
                <td className={tdCls}>{c.clientName}</td>
                <td className={tdCls + " whitespace-nowrap"}>{formatDateTime(c.createdAt)}</td>
                <td className={tdCls + " whitespace-nowrap"}>{c.lastUsedAt ? formatDateTime(c.lastUsedAt) : t("claude.never")}</td>
                <td className={tdCls + " whitespace-nowrap"}>{formatDateTime(c.expiresAt)}</td>
                <td className={tdCls}><Pill tone={TONE[c.status]}>{t(`claude.state.${c.status}`)}</Pill></td>
                <td className={tdCls + " text-right"}>
                  {c.status === "active" && <Button size="sm" variant="outline" onClick={() => revoke.show(c)}>{t("claude.revoke")}</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <ConfirmDialog
        open={revoke.open} onOpenChange={(o) => !o && revoke.hide()} title={t("claude.revokeTitle", { name: revoke.value?.clientName })}
        description={t("claude.revokeText")} confirmLabel={t("claude.revoke")} pending={doRevoke.isPending}
        onConfirm={() => revoke.value && doRevoke.mutate(revoke.value.id)}
      />
    </>
  );
}

export default function MyClaudeConnectionsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["claude-connections", "mine"], queryFn: () => api.claude.connections("mine") });
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title={t("claude.mine.title")} subtitle={t("claude.mine.subtitle")} />
      <QueryBoundary query={q}>
        {(rows) => rows.length === 0 ? <EmptyState text={t("claude.mine.empty")} /> : <ConnectionsTable rows={rows} queryKey={["claude-connections", "mine"]} />}
      </QueryBoundary>
      <Panel><p className="text-sm text-muted-foreground">{t("claude.mine.guide")}</p></Panel>
    </div>
  );
}
