import { GTProvider, getLocale } from "gt-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { getFormattingLocale, getEmbeddedTranslations, subscribeI18n } from "./runtime";

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const locale = useSyncExternalStore(subscribeI18n, getLocale);
  const translations = useSyncExternalStore(subscribeI18n, getEmbeddedTranslations);
  return import.meta.env.T3_CONVERSATION_EMBEDDED ? (
    <GTProvider locale={locale} translations={translations} _syncConditions={false}>
      {children}
    </GTProvider>
  ) : (
    <GTProvider>{children}</GTProvider>
  );
}
