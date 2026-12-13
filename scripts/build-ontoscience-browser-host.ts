// oxlint-disable effecttsgo/node-builtin-import -- Standalone Node artifact builder uses native filesystem and path APIs.
/** Build native browser owners for an embedding Electron host, without the T3 shell. */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { Rolldown } from "vite-plus/pack";
import { isDesktopRuntimeExternalDependency } from "./lib/desktop-external-packages.ts";
const root = NodePath.resolve(import.meta.dirname, "..");
const out = NodePath.resolve(root, "apps/desktop/dist-browser-host");
await NodeFSP.rm(out, { recursive: true, force: true });
await NodeFSP.mkdir(out, { recursive: true });
const bundle = await Rolldown.rolldown({
  input: NodePath.resolve(root, "apps/desktop/src/ontoscienceBrowserHost.ts"),
  platform: "node",
  external: (id) =>
    id.startsWith("node:") || id === "electron" || isDesktopRuntimeExternalDependency(id),
});
try {
  await bundle.write({
    file: NodePath.resolve(out, "ontoscienceBrowserHost.cjs"),
    format: "cjs",
    sourcemap: false,
    codeSplitting: false,
  });
} finally {
  await bundle.close();
}

const clientOut = NodePath.resolve(root, "apps/desktop/dist-browser-client");
await NodeFSP.rm(clientOut, { recursive: true, force: true });
await NodeFSP.mkdir(clientOut, { recursive: true });
const device = await Rolldown.rolldown({
  input: NodePath.resolve(root, "packages/client-runtime/src/device/stream.ts"),
  platform: "browser",
});
try {
  await device.write({
    file: NodePath.resolve(clientOut, "deviceStream.js"),
    format: "es",
    sourcemap: false,
    codeSplitting: false,
  });
} finally {
  await device.close();
}
