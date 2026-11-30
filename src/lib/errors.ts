import type { TFunction } from "i18next";
import { ApiError, errorKey } from "./api";

/** Human message for an API failure: server message when present, else a translated fallback. */
export function errorMessage(e: unknown, t: TFunction): string {
  const k = errorKey(e);
  if (k === "network" || k === "rateLimited" || k === "unauthorized") return t(`errors.${k}`);
  if (e instanceof ApiError && e.message) return e.message;
  return t("common.error");
}
