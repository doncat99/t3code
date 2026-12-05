import { createMemoryHistory } from "@tanstack/react-router";
import { AppRoot } from "../../../apps/web/src/AppRoot";
import { startAppServices } from "../../../apps/web/src/appInit";
import { whenLocaleReady } from "../../../apps/web/src/i18n/runtime";
import { setWorkbenchLayout, type WorkbenchHostOptions } from "../../../apps/web/src/workbenchHost";
import "../../../apps/web/src/index.css";

export async function createWorkbench(options: WorkbenchHostOptions) {
  const router = startAppServices({
    history: createMemoryHistory({ initialEntries: [options.initialPath ?? "/"] }),
    hostOwnsAppearance: true,
  });
  await router.load();
  await whenLocaleReady();
  return {
    Component: function NativeWorkbench() {
      return <AppRoot router={router} />;
    },
    navigate: (path: string, layout: WorkbenchHostOptions["layout"] = "workbench") => {
      if (!path.startsWith("/") || path.startsWith("//"))
        throw new Error("Workbench navigation must be an internal route.");
      setWorkbenchLayout(layout);
      return router.navigate({ to: path });
    },
  };
}
