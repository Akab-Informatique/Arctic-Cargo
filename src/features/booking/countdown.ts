import { useEffect, useState } from "react";
import type { TFunction } from "i18next";

/** Current time, refreshed every minute. */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "expire dans 5 h" / "expires in 5 h"; urgent under 2 h. */
export function countdown(t: TFunction, iso: string | null | undefined, now: number): { text: string; urgent: boolean; expired: boolean } | null {
  if (!iso) return null;
  const left = new Date(iso).getTime() - now;
  if (!isFinite(left)) return null;
  if (left <= 0) return { text: t("hold.expired"), urgent: true, expired: true };
  const mins = Math.max(1, Math.ceil(left / 60_000));
  const time = mins < 60 ? t("hold.min", { n: mins }) : mins < 48 * 60 ? t("hold.hr", { n: Math.ceil(mins / 60) }) : t("hold.day", { n: Math.ceil(mins / 1440) });
  return { text: t("hold.expiresIn", { time }), urgent: left < 2 * 3600_000, expired: false };
}
