/** Embeddable native browser owners. Does not boot the T3 shell or account system. */
import { BrowserImportInput } from "@t3tools/contracts/browserImport";
import { BrowserProfileId } from "@t3tools/contracts/browserProfile";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Signature from "effect/crypto/Signature";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { layerWindowsRegistry, readManagedPolicy } from "@t3tools/shared/managedPolicyFile";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Fiber from "effect/Fiber";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ElectronApp from "./electron/ElectronApp.ts";
import * as ElectronDialog from "./electron/ElectronDialog.ts";
import * as DesktopManagedPolicy from "./app/DesktopManagedPolicy.ts";
import * as BrowserSession from "./preview/BrowserSession.ts";
import * as BrowserImport from "./preview/BrowserImport/BrowserImport.ts";
import { LinuxBrowserSecretPath } from "./preview/BrowserImport/LinuxBrowserSecret.ts";
import * as DesktopBrowserHost from "./preview/DesktopBrowserHost.ts";
import type {
  DesktopBrowserTabKey,
  DesktopBrowserTabDebugger,
} from "./preview/DesktopBrowserHost.ts";

const decodeProfileId = Schema.decodeSync(BrowserProfileId);
const decodeImportInput = Schema.decodeUnknownEffect(BrowserImportInput);

export function createOntoScienceBrowserHost(options: { linuxSecretPath?: string } = {}) {
  const policy = Layer.effect(
    DesktopManagedPolicy.DesktopManagedPolicy,
    Effect.gen(function* () {
      const services =
        yield* Effect.context<Effect.Services<ReturnType<typeof readManagedPolicy>>>();
      const read = yield* Effect.cached(
        readManagedPolicy(yield* HostProcess.Platform).pipe(Effect.provide(services)),
      );
      return DesktopManagedPolicy.DesktopManagedPolicy.of({ read });
    }),
  ).pipe(Layer.provide(layerWindowsRegistry(() => import("ffi-rs"))));
  const sessions = BrowserSession.layer.pipe(
    Layer.provide(
      Layer.mergeAll(ElectronApp.layer, ElectronDialog.layer, NodeServices.layer, NodeCrypto.layer),
    ),
  );
  const imports = BrowserImport.layer.pipe(
    Layer.provideMerge(sessions),
    Layer.provide(
      Layer.mergeAll(
        policy.pipe(Layer.provide(NodeServices.layer)),
        NodeServices.layer,
        Layer.succeed(LinuxBrowserSecretPath, options.linuxSecretPath),
      ),
    ),
  );
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(imports, DesktopBrowserHost.layer).pipe(
      Layer.provideMerge(NodeServices.layer),
      Layer.provideMerge(NodeHttpClient.layerUndici),
      Layer.provideMerge(Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
    ),
  );
  const sessionScope = (scope: string, profileId: string) =>
    JSON.stringify([scope, decodeProfileId(profileId)]);
  return {
    getSession(scope: string, profileId: string) {
      const target = sessionScope(scope, profileId);
      return runtime.runPromise(
        Effect.gen(function* () {
          const owner = yield* BrowserSession.BrowserSession;
          yield* owner.getSession(target, true, "profile");
          return { partition: yield* owner.getPartition(target, true, "profile"), profileId };
        }),
      );
    },
    listImportSources() {
      return runtime.runPromise(
        Effect.flatMap(BrowserImport.BrowserImport, (owner) => owner.listSources),
      );
    },
    importCookies(scope: string, input: unknown) {
      return runtime.runPromise(
        Effect.gen(function* () {
          const decoded = yield* decodeImportInput(input);
          const owner = yield* BrowserImport.BrowserImport;
          return yield* owner.importCookies({
            input: decoded,
            scope: sessionScope(scope, decoded.targetProfileId),
            persistent: true,
            namespace: "profile",
          });
        }),
      );
    },
    clearData(partition: string, cookies: boolean, cache: boolean) {
      return runtime.runPromise(
        Effect.gen(function* () {
          const owner = yield* BrowserSession.BrowserSession;
          if (!owner.isPartition(partition)) throw new Error("Invalid native browser partition");
          if (cookies) yield* owner.clearCookies([partition]);
          if (cache) yield* owner.clearCache([partition]);
        }),
      );
    },
    async attach(key: DesktopBrowserTabKey, guest: DesktopBrowserTabDebugger) {
      const owner = await runtime.runPromise(DesktopBrowserHost.DesktopBrowserHost);
      owner.attach(key, guest);
    },
    async detach(key: DesktopBrowserTabKey) {
      const owner = await runtime.runPromise(DesktopBrowserHost.DesktopBrowserHost);
      owner.detach(key);
    },
    command(line: string) {
      return runtime.runPromise(
        Effect.flatMap(DesktopBrowserHost.DesktopBrowserHost, (owner) =>
          owner.handleCommandLine(line),
        ),
      );
    },
    subscribe(listener: (line: Uint8Array) => void) {
      const fiber = runtime.runFork(
        Effect.flatMap(DesktopBrowserHost.DesktopBrowserHost, (owner) =>
          Stream.runForEach(owner.events, (line) => Effect.sync(() => listener(line))),
        ),
      );
      return () => runtime.runPromise(Fiber.interrupt(fiber)).then(() => undefined);
    },
    dispose: () => runtime.dispose(),
  };
}
