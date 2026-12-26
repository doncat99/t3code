import { getLocale, getTranslationsSnapshot, setLocale } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { DEFAULT_LOCALE, resolveWebLocaleSelection } from "./locales";

const listeners = new Set<() => void>();
let formattingLocale: string | undefined;
let embeddedTranslations: Awaited<ReturnType<typeof getTranslationsSnapshot>> = {};
let requested: ReturnType<typeof resolveWebLocaleSelection> | undefined;
let pending = Promise.resolve();
let started = false;
let subscribed = false;
let hostLanguageObserver: MutationObserver | undefined;

async function activate(selection: ReturnType<typeof resolveWebLocaleSelection>): Promise<void> {
  let next = selection.formattingLocale;
  try {
    await setLocale(selection.catalogLocale);
  } catch (error) {
    if (requested !== selection) return;
    console.warn("Could not load language", selection.catalogLocale, error);
    // A failed switch keeps the working catalog. On startup a stale cookie isn't a loaded catalog.
    if (started) return;
    await setLocale(DEFAULT_LOCALE);
    next = undefined;
  }
  if (requested !== selection) return;
  if (import.meta.env.T3_CONVERSATION_EMBEDDED) {
    const translations = await getTranslationsSnapshot(getLocale());
    if (requested !== selection) return;
    embeddedTranslations = translations;
  }
  started = true;
  applyFormatting(next);
}

function applyFormatting(next: string | undefined) {
  if (formattingLocale === next) return;
  formattingLocale = next;
  for (const listener of listeners) listener();
}

function applyLanguageSetting(): void {
  // Not desktopBridge.getSystemLocale(): that is the regional/time locale, not the UI language.
  const embedded = Boolean(import.meta.env.T3_CONVERSATION_EMBEDDED);
  const language = embedded
    ? document.documentElement.lang || DEFAULT_LOCALE
    : getClientSettings().language;
  const resolved = resolveWebLocaleSelection(
    language,
    embedded ? [language] : navigator.languages,
    embedded ? [] : window.desktopBridge?.getPreferredSystemLanguages(),
  );
  const selection = embedded ? { ...resolved, formattingLocale: language } : resolved;
  if (
    requested?.catalogLocale === selection.catalogLocale &&
    requested.formattingLocale === selection.formattingLocale
  )
    return;
  requested = selection;
  pending = activate(selection);
}

export function startI18n(): void {
  if (subscribed) return;
  subscribed = true;
  if (import.meta.env.T3_CONVERSATION_EMBEDDED) {
    hostLanguageObserver = new MutationObserver(applyLanguageSetting);
    hostLanguageObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["lang"],
    });
  } else {
    subscribeClientSettings(applyLanguageSetting);
    window.addEventListener("languagechange", applyLanguageSetting);
  }
  applyLanguageSetting();
}

export async function whenLocaleReady(): Promise<void> {
  // Settings hydration can supersede the initial selection while its catalog loads.
  let current;
  do {
    current = pending;
    await current;
  } while (current !== pending);
}

export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getFormattingLocale(): string | undefined {
  return formattingLocale;
}

export function getI18nSnapshot() {
  return { locale: getLocale(), formattingLocale };
}

export function getEmbeddedTranslations() {
  return embeddedTranslations;
}
