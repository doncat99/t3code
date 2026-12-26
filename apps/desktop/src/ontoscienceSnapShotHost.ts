// oxlint-disable effecttsgo/node-builtin-import -- Embedding boundary persists settings before constructing the native Effect runtime.
/** Native SnapShots embedded in the OntoScience Electron window, without the T3 shell. */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as Electron from "electron";
import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { DesktopSnapShotSetupAction, type DesktopSnapShotEvent } from "@t3tools/contracts/ipc";
import { SnapShotShortcut } from "@t3tools/contracts/settings";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { DesktopSnapShot, makeForHost } from "./snapShot/DesktopSnapShot.ts";
import { MAC_PERMISSION_SETTINGS_URLS } from "./permissions/MacPermission.ts";

const decodeSettings = Schema.decodeUnknownSync(ClientSettingsSchema);
const decodeSetup = Schema.decodeUnknownSync(DesktopSnapShotSetupAction);
const decodeShortcut = Schema.decodeUnknownSync(SnapShotShortcut);

export function createOntoScienceSnapShotHost(options: {
  stateDir: string;
  resourcesPath: string;
  getWindow: () => Electron.BrowserWindow | undefined;
  onEvent: (event: DesktopSnapShotEvent) => void;
}) {
  const settingsPath = NodePath.join(options.stateDir, "snapshot-settings.json");
  async function readSettings() {
    try {
      return decodeSettings(JSON.parse(await NodeFSP.readFile(settingsPath, "utf8")));
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code === "ENOENT") return DEFAULT_CLIENT_SETTINGS;
      throw reason;
    }
  }
  const service = Layer.effect(
    DesktopSnapShot,
    Effect.flatMap(HostProcess.Platform, (platform) =>
      makeForHost({
        environment: {
          platform,
          stateDir: options.stateDir,
          linuxDesktopEntryName: "ontoscience.desktop",
          isPackaged: true,
          resourcesPath: options.resourcesPath,
          appRoot: options.resourcesPath,
          linuxApplicationsDir: NodePath.join(NodeOS.homedir(), ".local/share/applications"),
          displayName: Electron.app.getName(),
        },
        clientSettings: { get: Effect.promise(readSettings).pipe(Effect.asSome) },
        permissions: {
          showHelper: (permission) =>
            Effect.promise(async () => {
              await Electron.shell.openExternal(MAC_PERMISSION_SETTINGS_URLS[permission]);
            }),
        },
        desktopWindow: {
          dispatchSnapShotEvent: (event) => Effect.sync(() => options.onEvent(event)),
          prepareCaptureReveal: Effect.void,
          activate: Effect.sync(() => {
            const window = options.getWindow();
            if (!window) throw new Error("OntoScience window is unavailable.");
            if (window.isMinimized()) window.restore();
            window.show();
            window.focus();
          }),
        },
      }),
    ),
  ).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
  const runtime = ManagedRuntime.make(service);
  const call = <A, E>(operation: (owner: DesktopSnapShot["Service"]) => Effect.Effect<A, E>) =>
    runtime.runPromise(Effect.flatMap(DesktopSnapShot, operation));
  const state = async () => ({
    ...(await call((owner) => owner.state)),
    settings: Object.fromEntries(
      Object.entries(await readSettings()).filter(([key]) => key.startsWith("snapShot")),
    ),
  });
  return {
    initialize: () => call((owner) => owner.initialize),
    state,
    async configure(value: unknown) {
      const current = await readSettings();
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        Object.keys(value).some(
          (key) => !key.startsWith("snapShot") || !Object.hasOwn(DEFAULT_CLIENT_SETTINGS, key),
        )
      )
        throw new Error("Invalid SnapShot settings.");
      const settings = decodeSettings({ ...current, ...value });
      await call((owner) => owner.configure(settings));
      await NodeFSP.mkdir(options.stateDir, { recursive: true });
      await NodeFSP.writeFile(`${settingsPath}.tmp`, JSON.stringify(settings), { mode: 0o600 });
      await NodeFSP.rename(`${settingsPath}.tmp`, settingsPath);
      return state();
    },
    requestPermissions: (includeAccessibility: boolean) =>
      call((owner) => owner.requestPermissions(includeAccessibility)),
    setup: (action: unknown) => call((owner) => owner.setup(decodeSetup(action))),
    checkShortcut: (shortcut: unknown) =>
      call((owner) => owner.checkShortcut(decodeShortcut(shortcut))),
    listPending: () => call((owner) => owner.listPending),
    read: (id: string) => call((owner) => owner.read(id)),
    acknowledge: (id: string) => call((owner) => owner.acknowledge(id)),
    capture: () => call((owner) => owner.capture),
    dispose: () => runtime.dispose(),
  };
}
