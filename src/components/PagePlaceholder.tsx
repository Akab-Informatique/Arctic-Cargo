import { useTranslation } from "react-i18next";

/** Temporary page: just a title. `titleKey` is an i18n key. */
export function PagePlaceholder({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return <h1 className="text-2xl">{t(titleKey)}</h1>;
}
