import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import "./i18n.claude";

export function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ }
  };
  return (
    <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? t("claude.copied") : t("claude.copy")}
    </Button>
  );
}

export function CodeBlock({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 select-all whitespace-pre-wrap break-all rounded-md border bg-muted px-3 py-2 text-xs">{text}</code>
      <CopyButton text={text} />
    </div>
  );
}
