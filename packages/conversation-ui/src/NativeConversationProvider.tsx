import type { ReactNode } from "react";
import { GTProvider, initializeGTSPA } from "gt-react";
import { AppAtomRegistryProvider } from "../../../apps/web/src/rpc/atomRegistry";
import { TooltipProvider } from "../../../apps/web/src/components/ui/tooltip";
import { SharedTooltipProvider } from "../../../apps/web/src/components/ui/shared-tooltip";
void initializeGTSPA({
  defaultLocale: "en",
  locales: ["en"],
  locale: "en",
  loadTranslations: async () => ({}),
  cacheExpiryTime: null,
});
export function NativeConversationProvider({ children }: { children: ReactNode }) {
  return (
    <GTProvider locale="en" translations={{ en: {} }}>
      <AppAtomRegistryProvider>
        <TooltipProvider>
          <SharedTooltipProvider>{children}</SharedTooltipProvider>
        </TooltipProvider>
      </AppAtomRegistryProvider>
    </GTProvider>
  );
}
