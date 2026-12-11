export type MarketingLang = "fr" | "en";
export type PlanState = "ready" | "retry" | "sent" | "skipped" | "gave_up" | "no_email" | "suppressed" | "no_consent" | "already_booked";
export interface MarketingStatus {
  paused: boolean; company: ("address" | "contact" | "name")[]; provider: "mailjet" | "smtp" | "log"; catchUpDays: number; variables: string[]; unsubscribed: number;
}
export interface MarketingUpcoming {
  rentalId: string; startKey: string; sendDate: string; anniversary: string; timing: "before" | "due" | "late"; state: PlanState;
  email: string; firstName: string; company: string; modelName: string; modelId: string; language: MarketingLang; basis: "express" | "implied" | null;
}
export interface MarketingSent {
  id: string; rentalId: string; email: string; company: string; modelName: string; anniversary: string; language: MarketingLang;
  basis: "express" | "implied"; status: "sending" | "sent" | "failed" | "skipped"; error: string; sentAt: string | null; createdAt: string; renewUses: number;
}
export interface MarketingTemplate { subject: string; body: string }
export interface MarketingPreview { subject: string; text: string; html: string; problems: string[] }
export interface MarketingSuppression { id: string; email: string; source: "link" | "one_click" | "account" | "manual"; createdAt: string }
