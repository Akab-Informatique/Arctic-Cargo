import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import fr from "./fr";
import en from "./en";

export type Locale = "fr" | "en";
const KEY = "arctic.locale";

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "fr" || saved === "en") return saved;
  } catch {
    /* storage unavailable */
  }
  return "fr";
}

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr }, en: { translation: en } },
  lng: initialLocale(),
  fallbackLng: "fr",
  interpolation: { escapeValue: false },
  returnNull: false,
});

function applyLocale(lng: string) {
  document.documentElement.lang = lng === "en" ? "en" : "fr";
}
applyLocale(i18n.language);
i18n.on("languageChanged", applyLocale);

export function setLocale(l: Locale) {
  void i18n.changeLanguage(l);
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* ignore */
  }
}

export function currentLocale(): Locale {
  return i18n.language === "en" ? "en" : "fr";
}

/**
 * Register extra translations from a feature folder (deep-merged, default namespace "translation").
 * Call it at module top level in the feature, e.g.
 *   addTranslations("fr", "translation", { trailers: { title: "Remorques" } });
 *   addTranslations("en", "translation", { trailers: { title: "Trailers" } });
 */
export function addTranslations(lng: Locale, ns: string, obj: Record<string, unknown>) {
  i18n.addResourceBundle(lng, ns, obj, true, false);
}

export default i18n;
