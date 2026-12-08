import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import "./i18n";
import { publicApi, type ConditionBlock } from "./api";

/** The client's rental contract, verbatim, as returned by the server. */
export default function ConditionsContent({ lang }: { lang: "fr" | "en" }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["pub", "conditions", lang], queryFn: () => publicApi.conditions(lang), staleTime: 3600_000 });
  if (q.isError) return <p role="alert" className="text-sm font-medium text-red-700">{t("pub.form.conditionsError")}</p>;
  if (!q.data) return <Skeleton className="h-64 w-full" />;
  const out: React.ReactNode[] = [];
  let items: string[] = [];
  const flush = (k: number) => {
    if (items.length) out.push(<ul key={`ul${k}`} className="list-disc space-y-1 pl-6">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>);
    items = [];
  };
  q.data.blocks.forEach((b: ConditionBlock, i) => {
    if (b.kind === "li") {
      items.push(b.text);
      return;
    }
    flush(i);
    if (b.kind === "h1") out.push(<h2 key={i} className="text-xl font-semibold text-navy">{b.text}</h2>);
    else if (b.kind === "h2") out.push(<h3 key={i} className="pt-2 text-base font-semibold text-navy">{b.text}</h3>);
    else if (b.kind === "rule") out.push(<hr key={i} />);
    else if (b.kind === "quote") out.push(<blockquote key={i} className="border-l-4 border-navy pl-3 italic">{b.text}</blockquote>);
    else out.push(<p key={i}>{b.text}</p>);
  });
  flush(9999);
  return <div className="space-y-3 text-sm leading-relaxed">{out}</div>;
}
