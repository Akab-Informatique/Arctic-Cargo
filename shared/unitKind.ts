// A rentable unit is either a trailer (on wheels, delivered hitched) or a box (same cold room, set directly on the ground).
export const UNIT_KINDS = ["trailer", "box"] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];

export const asUnitKind = (v: unknown): UnitKind => (v === "box" ? "box" : "trailer");

/** "remorque" / "boîte" (fr), "trailer" / "box" (en). */
export function unitWord(kind: UnitKind, lang: string, opts: { plural?: boolean; capital?: boolean } = {}): string {
  const en = lang === "en";
  const base = kind === "box" ? (en ? "box" : "boîte") : en ? "trailer" : "remorque";
  const word = opts.plural ? (en && kind === "box" ? "boxes" : `${base}s`) : base;
  return opts.capital ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

/** Rewrites free text that says trailer / remorque for a box (no-op for trailers). Keeps the capital letter. */
export function withUnitWording(text: string, kind: UnitKind, lang: string): string {
  if (kind !== "box") return text;
  if (lang === "en") {
    return text.replace(/\btrailers\b/g, "boxes").replace(/\bTrailers\b/g, "Boxes").replace(/\btrailer\b/g, "box").replace(/\bTrailer\b/g, "Box");
  }
  return text.replace(/\bremorques\b/g, "boîtes").replace(/\bRemorques\b/g, "Boîtes").replace(/\bremorque\b/g, "boîte").replace(/\bRemorque\b/g, "Boîte");
}
