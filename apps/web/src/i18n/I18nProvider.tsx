import { GTProvider } from "gt-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { getFormattingLocale, getI18nSnapshot, subscribeI18n } from "./runtime";

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const { locale, translations } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const embedded = Boolean(import.meta.env.T3_CONVERSATION_EMBEDDED);
  if (embedded && !translations) return null;
  // Supplying translations keeps embedded GT from writing the host document language.
  return (
    <GTProvider
      locale={locale}
      translations={embedded ? translations : undefined}
      _syncConditions={!embedded}
    >
      {children}
    </GTProvider>
  );
}
