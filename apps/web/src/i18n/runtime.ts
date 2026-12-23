import { getTranslationsSnapshot } from "gt-react";

import { initializeI18n } from "./initializeI18n";
import { DEFAULT_LOCALE, resolveWebLocaleSelection } from "./locales";
import { setActiveLocale } from "./messages";

export interface I18nSnapshot {
  readonly locale: string;
  readonly formattingLocale: string | undefined;
  readonly translations?: Awaited<ReturnType<typeof getTranslationsSnapshot>>;
}

const listeners = new Set<() => void>();
let snapshot: I18nSnapshot = { locale: DEFAULT_LOCALE, formattingLocale: undefined };
let requestedLocale: ReturnType<typeof resolveWebLocaleSelection> = {
  catalogLocale: DEFAULT_LOCALE,
  formattingLocale: undefined,
};
let hostLanguageObserver: MutationObserver | undefined;
let started = false;
let embedded = false;
let clientLanguage: { get(): string; subscribe(listener: () => void): () => void } | undefined;

function activateLocale(
  locale: string,
  translations: Awaited<ReturnType<typeof getTranslationsSnapshot>>,
): void {
  if (requestedLocale.catalogLocale !== locale) return;
  const { formattingLocale } = requestedLocale;
  if (
    snapshot.locale === locale &&
    snapshot.formattingLocale === formattingLocale &&
    snapshot.translations
  )
    return;
  snapshot = { locale, formattingLocale, translations };
  setActiveLocale(locale);
  for (const listener of listeners) listener();
}

function applyLanguageSetting(): void {
  // Not desktopBridge.getSystemLocale(): that is the regional/time locale, not the UI language.
  const language = embedded
    ? document.documentElement.lang || DEFAULT_LOCALE
    : clientLanguage!.get();
  requestedLocale = resolveWebLocaleSelection(
    language,
    embedded ? [language] : navigator.languages,
    embedded ? [] : window.desktopBridge?.getPreferredSystemLanguages(),
  );
  if (embedded) requestedLocale = { ...requestedLocale, formattingLocale: language };
  void whenLocaleReady();
}

export function startI18n(settings?: {
  get(): string;
  subscribe(listener: () => void): () => void;
}): void {
  if (started) return;
  embedded = Boolean(import.meta.env.T3_CONVERSATION_EMBEDDED);
  if (!embedded && !settings) {
    throw new Error("Client language settings are required.");
  }
  clientLanguage = settings;
  started = true;
  initializeI18n();
  if (embedded) {
    hostLanguageObserver?.disconnect();
    hostLanguageObserver = new MutationObserver(applyLanguageSetting);
    hostLanguageObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
  } else {
    clientLanguage!.subscribe(applyLanguageSetting);
    window.addEventListener("languagechange", applyLanguageSetting);
  }
  applyLanguageSetting();
}

/**
 * Resolves once the requested locale's catalog is in GT's cache; immediate for English. GT's
 * provider then renders that locale without a fallback first, so the splash screen is replaced
 * by the app and the language, dates and call-time formatting switch together. A catalog that
 * fails to load still activates: GT renders English and warns.
 */
export function whenLocaleReady(): Promise<void> {
  const locale = requestedLocale.catalogLocale;
  return getTranslationsSnapshot(locale).then((translations) =>
    activateLocale(locale, translations),
  );
}

export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getI18nSnapshot(): I18nSnapshot {
  return snapshot;
}

export function getFormattingLocale(): string | undefined {
  return snapshot.formattingLocale;
}
