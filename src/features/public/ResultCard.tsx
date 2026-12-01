import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { CalendarCheck, CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { diffDays } from "@/features/calendar/lib";
import { money } from "./lib";
import type { PublicModel, RangeAvailability } from "./api";

interface Props {
  models: PublicModel[];
  modelId: string;
  start: string;
  end: string;
  loading: boolean;
  error: boolean;
  data: RangeAvailability | undefined;
  onRetry: () => void;
  onBook: () => void;
}

export default function ResultCard(p: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const days = p.data?.days ?? diffDays(p.start, p.end) + 1;
  const quote = p.data?.models.find((m) => m.modelId === p.modelId);
  const model = p.models.find((m) => m.id === p.modelId);
  const notAvailable = !!quote && !quote.available && !p.loading && !p.error;
  const [dismissed, setDismissed] = useState<string>("");
  const key = `${p.modelId}|${p.start}|${p.end}`;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(notAvailable && dismissed !== key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notAvailable, key]);

  return (
    <section aria-labelledby="pub-result-h" className="rounded-xl border-2 border-primary/60 bg-white p-5 shadow-sm sm:p-7">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pub-result-h" className="text-xl font-semibold text-navy">
          {t("pub.result.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {p.start === p.end ? formatDate(p.start) : `${formatDate(p.start)} → ${formatDate(p.end)}`} · {t("pub.result.length", { count: days })}
        </p>
      </div>
      <div aria-live="polite" aria-busy={p.loading}>
        {p.loading ? (
          <div className="space-y-3" role="status">
            <span className="sr-only">{t("pub.result.loading")}</span>
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-12 w-72" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : p.error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-900">
            {t("pub.result.error")}
            <Button type="button" size="sm" variant="outline" onClick={p.onRetry}>
              {t("pub.retry")}
            </Button>
          </div>
        ) : !quote ? (
          <p className="text-sm text-muted-foreground">{t("pub.result.noModel")}</p>
        ) : quote.available ? (
          <div className="space-y-4">
            <p className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-900">
              <CircleCheck className="size-4" aria-hidden="true" />
              {model?.name ? `${model.name} · ` : ""}
              {t("pub.result.available")}
            </p>
            {p.data?.showPrices && quote.priceFrom != null ? (
              <div>
                <p className="text-4xl font-bold text-navy sm:text-5xl">{money(quote.priceFrom, lang)}</p>
                <p className="mt-1 text-sm font-medium text-foreground">{t("pub.result.from", { price: money(quote.priceFrom, lang) })}</p>
                {quote.priceWithOwnInsurance != null && quote.priceWithOwnInsurance !== quote.priceFrom ? (
                  <p className="mt-1 text-sm text-muted-foreground">{t("pub.result.ownInsurance", { price: money(quote.priceWithOwnInsurance, lang) })}</p>
                ) : null}
                <p className="mt-2 text-sm text-muted-foreground">{t("pub.result.note")}</p>
              </div>
            ) : null}
            <Button type="button" size="lg" className="h-12 w-full px-10 text-base sm:w-auto" onClick={p.onBook}>
              <CalendarCheck />
              {t("pub.result.book")}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-foreground">{t("pub.result.unavailable")}</p>
            <Button type="button" size="lg" className="h-12 w-full px-10 text-base sm:w-auto" onClick={p.onBook}>
              <CalendarCheck />
              {t("pub.result.fillForm")}
            </Button>
          </div>
        )}
      </div>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setDismissed(key);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="normal-case tracking-normal">{t("pub.result.unavailableTitle")}</DialogTitle>
            <DialogDescription className="text-base text-foreground">{t("pub.result.unavailable")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => { setOpen(false); setDismissed(key); }}>
              {t("pub.result.close")}
            </Button>
            <Button type="button" className="h-11" onClick={() => { setOpen(false); setDismissed(key); p.onBook(); }}>
              {t("pub.result.fillForm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
