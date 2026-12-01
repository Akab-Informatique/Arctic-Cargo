import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Panel, PageHeader } from "./shared";
import { ApiKeysTab } from "./ApiKeysTab";
import { ApiLogTab } from "./ApiLogTab";
import { IntegrationsTab } from "./IntegrationsTab";
import "./i18n.api";

/** Slot for the Claude / MCP connector (next step). */
function ClaudeTab() {
  const { t } = useTranslation();
  return (
    <Panel title={t("apiAdmin.claude.title")}>
      <p className="text-sm font-medium">{t("apiAdmin.claude.soon")}</p>
      <p className="mt-1 text-sm text-muted-foreground">{t("apiAdmin.claude.text")}</p>
    </Panel>
  );
}

const TABS = [
  { id: "keys", node: <ApiKeysTab /> },
  { id: "integrations", node: <IntegrationsTab /> },
  { id: "log", node: <ApiLogTab /> },
  { id: "claude", node: <ClaudeTab /> },
] as const;

export default function ApiAdminPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<string>("keys");
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={t("apiAdmin.title")} subtitle={t("apiAdmin.subtitle")} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap">
          {TABS.map((x) => <TabsTrigger key={x.id} value={x.id}>{t(`apiAdmin.tabs.${x.id}`)}</TabsTrigger>)}
        </TabsList>
        {TABS.map((x) => <TabsContent key={x.id} value={x.id} className="mt-3">{tab === x.id ? x.node : null}</TabsContent>)}
      </Tabs>
    </div>
  );
}
