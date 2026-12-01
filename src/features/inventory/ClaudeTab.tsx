import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { CodeBlock } from "@/features/claude/CopyButton";
import { ConnectionsTable } from "@/features/claude/MyClaudeConnectionsPage";
import "@/features/claude/i18n.claude";
import { EmptyState, Panel, QueryBoundary } from "./shared";
import "./i18n.api";

export function ClaudeTab() {
  const { t } = useTranslation();
  const info = useQuery({ queryKey: ["claude-info"], queryFn: api.claude.info });
  const grants = useQuery({ queryKey: ["claude-connections", "all"], queryFn: () => api.claude.connections("all") });
  const steps = t("claude.tab.web", { returnObjects: true }) as unknown as string[];
  const examples = t("claude.tab.examples", { returnObjects: true }) as unknown as string[];
  return (
    <div className="space-y-4">
      <Panel title={t("claude.tab.urlTitle")}>
        <p className="mb-2 text-sm text-muted-foreground">{t("claude.tab.urlHelp")}</p>
        <QueryBoundary query={info} rows={1}>{(i) => <CodeBlock text={i.mcpUrl} />}</QueryBoundary>
      </Panel>
      <Panel title={t("claude.tab.grantsTitle")}>
        <QueryBoundary query={grants}>
          {(rows) => {
            const active = rows.filter((r) => r.status === "active");
            return active.length === 0 ? <EmptyState text={t("claude.tab.grantsEmpty")} /> : <ConnectionsTable rows={active} showUser queryKey={["claude-connections", "all"]} />;
          }}
        </QueryBoundary>
      </Panel>
      <Panel title={t("claude.tab.guideTitle")}>
        <div className="space-y-5 text-sm">
          <section>
            <h3 className="mb-1 font-medium">{t("claude.tab.webTitle")}</h3>
            <ol className="list-decimal space-y-1 pl-5">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
          </section>
          <section>
            <h3 className="mb-1 font-medium">{t("claude.tab.desktopTitle")}</h3>
            <p>{t("claude.tab.desktop")}</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-medium">{t("claude.tab.codeTitle")}</h3>
            <p>{t("claude.tab.codeOauth")}</p>
            <QueryBoundary query={info} rows={1}>
              {(i) => (
                <>
                  <CodeBlock text={`claude mcp add --transport http arctic-cargo ${i.mcpUrl}`} />
                  <p>{t("claude.tab.codeKey")}</p>
                  <CodeBlock text={`claude mcp add --transport http arctic-cargo ${i.mcpUrl} --header "Authorization: Bearer ac_live_..."`} />
                </>
              )}
            </QueryBoundary>
          </section>
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900">{t("claude.tab.httpsNote")}</p>
          <section>
            <h3 className="mb-1 font-medium">{t("claude.tab.examplesTitle")}</h3>
            <ul className="list-disc space-y-1 pl-5">{examples.map((s) => <li key={s}>{s}</li>)}</ul>
          </section>
        </div>
      </Panel>
    </div>
  );
}
