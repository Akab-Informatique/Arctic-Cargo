import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import "./i18n.quote";

export interface AddressValue {
  street: string;
  city: string;
  postalCode: string;
  province: string;
  country: string;
}
export const PROVINCE_CODES = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"] as const;
export const EMPTY_ADDRESS: AddressValue = { street: "", city: "", postalCode: "", province: "QC", country: "Canada" };

type K = keyof AddressValue;
interface Props {
  /** Element ids are `${idPrefix}Street`, `...City`, `...PostalCode`, `...Province`, `...Country`. */
  idPrefix: string;
  /** autocomplete section: "shipping" or "billing". */
  section: "shipping" | "billing";
  value: AddressValue;
  onChange: (v: AddressValue) => void;
  errors?: Partial<Record<K, string>>;
  onBlurField?: (k: K) => void;
  postalHint?: string;
}

const selectCls =
  "h-11 w-full min-w-0 rounded-md border border-input bg-white px-3 text-base shadow-xs outline-none hover:border-ring/60 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 aria-invalid:border-destructive";

/** "h7n1a1" / "H7N-1A1" / "h7n  1a1" -> "H7N 1A1" while typing: uppercase, letters and digits only, space after the 3rd character. */
export function formatPostal(raw: string): string {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  return s.length > 3 ? `${s.slice(0, 3)} ${s.slice(3)}` : s;
}

/** Street / city / postal code / province / country, 2 columns from the sm breakpoint. */
export default function AddressFields({ idPrefix, section, value, onChange, errors = {}, onBlurField, postalHint }: Props) {
  const { t } = useTranslation();
  const set = (k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: k === "postalCode" ? formatPostal(e.target.value) : e.target.value });
  const id = (k: K) => `${idPrefix}${k[0].toUpperCase()}${k.slice(1)}`;
  const field = (k: K, label: string, autoComplete: string, children: (a: Record<string, unknown>) => React.ReactNode, wide = false, hint?: string) => {
    const err = errors[k];
    const a = {
      id: id(k),
      "aria-invalid": err ? true : undefined,
      "aria-describedby": err ? `${id(k)}-err` : hint ? `${id(k)}-hint` : undefined,
      autoComplete: `${section} ${autoComplete}`,
      onBlur: () => onBlurField?.(k),
    };
    return (
      <div className={cn("space-y-1.5", wide && "sm:col-span-2")}>
        <label htmlFor={id(k)} className="block text-sm font-medium text-navy">
          {label}
          <span aria-hidden="true" className="text-red-700"> *</span>
        </label>
        {children(a)}
        {err ? (
          <p id={`${id(k)}-err`} className="text-sm font-medium text-red-700">{err}</p>
        ) : hint ? (
          <p id={`${id(k)}-hint`} className="text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
    );
  };
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {field("street", t("pubq.addr.street"), "address-line1", (a) => <Input {...a} required aria-required="true" className="h-11 bg-white text-base" value={value.street} onChange={set("street")} />, true)}
      {field("city", t("pubq.addr.city"), "address-level2", (a) => <Input {...a} required aria-required="true" className="h-11 bg-white text-base" value={value.city} onChange={set("city")} />)}
      {field("postalCode", t("pubq.addr.postal"), "postal-code", (a) => <Input {...a} required aria-required="true" className="h-11 bg-white text-base uppercase" maxLength={7} value={value.postalCode} onChange={set("postalCode")} />, false, postalHint)}
      {field("province", t("pubq.addr.province"), "address-level1", (a) => (
        <select {...a} required className={selectCls} value={value.province} onChange={set("province")}>
          {PROVINCE_CODES.map((c) => <option key={c} value={c}>{t(`pubq.prov.${c}`)}</option>)}
        </select>
      ))}
      {field("country", t("pubq.addr.country"), "country-name", (a) => (
        <select {...a} required className={selectCls} value={value.country} onChange={set("country")}>
          <option value="Canada">{t("pubq.addr.canada")}</option>
        </select>
      ))}
    </div>
  );
}
