// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node artifact builder uses native filesystem and path APIs.
/** Build native SnapShots and its isolated helper workers for OntoScience. */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { Rolldown } from "vite-plus/pack";
import { isDesktopRuntimeExternalDependency } from "./lib/desktop-external-packages.ts";
const root = NodePath.resolve(import.meta.dirname, "..");
const out = NodePath.resolve(root, "apps/desktop/dist-snapshot-host");
await NodeFSP.rm(out, { recursive: true, force: true });
for (const [input, output] of [
  ["ontoscienceSnapShotHost.ts", "ontoscienceSnapShotHost.cjs"],
  ["snapShot/GlobalShiftShortcutWorker.ts", "snapShot/GlobalShiftShortcutWorker.cjs"],
  ["snapShot/SnapShotAccessibilityWorker.ts", "snapShot/SnapShotAccessibilityWorker.cjs"],
  ["snapShot/RegionSnapShotWorker.ts", "snapShot/RegionSnapShotWorker.cjs"],
] as const) {
  await NodeFSP.mkdir(NodePath.resolve(out, output, ".."), { recursive: true });
  const bundle = await Rolldown.rolldown({
    input: NodePath.resolve(root, "apps/desktop/src", input),
    platform: "node",
    external: (id) =>
      id.startsWith("node:") || id === "electron" || isDesktopRuntimeExternalDependency(id),
  });
  try {
    await bundle.write({
      file: NodePath.resolve(out, output),
      format: "cjs",
      sourcemap: false,
      codeSplitting: false,
    });
  } finally {
    await bundle.close();
  }
}
