import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ConversationLayoutContext } from "./conversationLayout";
import { ThreadRouteView } from "./components/ThreadRouteView";
import { SidebarProvider } from "./components/ui/sidebar";

import { snapshot, subscribe } from "./workbenchSurfaceRegistry";

export function WorkbenchSurfaces({ children }: { readonly children: ReactNode }) {
  const mounted = useSyncExternalStore(subscribe, snapshot, snapshot);
  return mounted.map((surface) => {
    if (surface.layout === "workbench") return createPortal(children, surface.container);
    const parts = surface.path.split("?")[0]!.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length !== 2)
      throw new Error("A conversation surface requires a native thread route.");
    return createPortal(
      <ConversationLayoutContext value={surface.layout}>
        <SidebarProvider defaultOpen={false} className="h-full! min-h-0!">
          <ThreadRouteView
            target={{
              kind: "server",
              threadRef: {
                environmentId: parts[0] as EnvironmentId,
                threadId: parts[1] as ThreadId,
              },
            }}
          />
        </SidebarProvider>
      </ConversationLayoutContext>,
      surface.container,
    );
  });
}
