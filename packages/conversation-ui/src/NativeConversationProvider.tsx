import type { ReactNode } from "react";
import { useEffect } from "react";
import { I18nProvider } from "../../../apps/web/src/i18n/I18nProvider";
import { startI18n } from "../../../apps/web/src/i18n/runtime";
import { AppAtomRegistryProvider } from "../../../apps/web/src/rpc/atomRegistry";
import { TooltipProvider } from "../../../apps/web/src/components/ui/tooltip";
import { SharedTooltipProvider } from "../../../apps/web/src/components/ui/shared-tooltip";
export function NativeConversationProvider({ children }: { children: ReactNode }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- standalone native surfaces follow the host language through the app's shared runtime
  useEffect(startI18n, []);
  return (
    <I18nProvider>
      <AppAtomRegistryProvider>
        <TooltipProvider>
          <SharedTooltipProvider>{children}</SharedTooltipProvider>
        </TooltipProvider>
      </AppAtomRegistryProvider>
    </I18nProvider>
  );
}
