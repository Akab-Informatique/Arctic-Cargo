import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";

const parse = (s: string) => Number(s.trim().replace(",", "."));

/** Numeric input bound to a number; keeps what the user types until it is a valid number. */
export function NumInput({ id, value, onChange, disabled, min = 0, className }: {
  id?: string; value: number; onChange: (n: number) => void; disabled?: boolean; min?: number; className?: string;
}) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => {
    setTxt((cur) => (cur.trim() !== "" && parse(cur) === value ? cur : String(value)));
  }, [value]);
  return (
    <Input
      id={id} inputMode="decimal" className={className} value={txt} disabled={disabled}
      aria-invalid={txt.trim() === "" || !Number.isFinite(parse(txt)) || parse(txt) < min}
      onChange={(e) => {
        setTxt(e.target.value);
        const n = parse(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= min) onChange(n);
      }}
      onBlur={() => setTxt(String(value))}
    />
  );
}

/** Optional number: empty = undefined. */
export function OptNumInput({ id, value, onChange, disabled, placeholder }: {
  id?: string; value: number | undefined; onChange: (n: number | undefined) => void; disabled?: boolean; placeholder?: string;
}) {
  const [txt, setTxt] = useState(value === undefined ? "" : String(value));
  useEffect(() => {
    setTxt((cur) => ((cur.trim() === "" && value === undefined) || (cur.trim() !== "" && parse(cur) === value) ? cur : value === undefined ? "" : String(value)));
  }, [value]);
  return (
    <Input
      id={id} inputMode="decimal" value={txt} disabled={disabled} placeholder={placeholder}
      onChange={(e) => {
        setTxt(e.target.value);
        const v = e.target.value.trim();
        if (v === "") return onChange(undefined);
        const n = parse(v);
        if (Number.isFinite(n) && n >= 0) onChange(n);
      }}
      onBlur={() => setTxt(value === undefined ? "" : String(value))}
    />
  );
}
