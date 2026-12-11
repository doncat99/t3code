import { createRoot } from "react-dom/client";
import { useEffect, useRef } from "react";
import { attachWorkbenchSurface } from "../../../apps/web/src/workbenchSurfaceRegistry";
import { createMemoryHistory } from "@tanstack/react-router";
import { AppRoot } from "../../../apps/web/src/AppRoot";
import { startAppServices } from "../../../apps/web/src/appInit";
import { syncEmbeddedAppearance } from "../../../apps/web/src/theme/embeddedAppearance";
import { whenLocaleReady } from "../../../apps/web/src/i18n/runtime";
import {
  setWorkbenchLayout,
  readWorkbenchLayout,
  workbenchPortalContainer,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
import "./workbench.css";

export async function createWorkbench(options: WorkbenchHostOptions) {
  syncEmbeddedAppearance();
  const router = startAppServices({
    history: createMemoryHistory({ initialEntries: [options.initialPath ?? "/"] }),
    hostOwnsAppearance: true,
  });
  await router.load();
  router.subscribe("onResolved", () => {
    if (readWorkbenchLayout() === "workbench") options.onPathChange?.(router.state.location.href);
  });
  await whenLocaleReady();
  const rootContainer = document.createElement("div");
  rootContainer.style.display = "contents";
  workbenchPortalContainer().append(rootContainer);
  const root = createRoot(rootContainer);
  root.render(<AppRoot router={router} />);
  const navigate = async (path: string) => {
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("Workbench navigation must be an internal route.");
    setWorkbenchLayout("workbench");
    await router.navigate({ to: path });
  };
  return {
    navigate,
    createSurface: async (path: string, layout: WorkbenchHostOptions["layout"] = "workbench") => {
      if (!path.startsWith("/") || path.startsWith("//"))
        throw new Error("Workbench navigation must be an internal route.");
      if (layout === "workbench") {
        await navigate(path);
      }
      return {
        Component: function NativeWorkbenchSurface() {
          const container = useRef<HTMLDivElement>(null);
          // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attach this host container to the single native React root
          useEffect(() => {
            if (!container.current) return;
            return attachWorkbenchSurface({ container: container.current, path, layout });
          }, []);
          return <div ref={container} className="flex min-h-0 min-w-0 flex-1" />;
        },
      };
    },
  };
}
