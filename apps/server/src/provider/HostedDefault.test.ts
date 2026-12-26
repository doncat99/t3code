import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import {
  HostedDefault,
  hostedClaudeInstance,
  hostedDefaultEnvironment,
  hostedDefaultInstance,
} from "./HostedDefault.ts";
import { tokenizeCliArgs } from "@t3tools/shared/cliArgs";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HttpClient from "effect/http/HttpClient";
import * as ModelManifest from "./ModelManifest.ts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { ServerSettingsService } from "../serverSettings.ts";
import { seedHostedDefault } from "./HostedDefault.ts";
import * as CodexInstallation from "./CodexInstallation.ts";
import * as Layer from "effect/Layer";
import * as Exit from "effect/Exit";
import { HOSTED_DEFAULT_INSTANCE_ID } from "@t3tools/contracts/hostedDefault";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { refreshHostedProviders } from "./ProviderInstanceRegistryHydration.ts";
import { ProviderInstanceRegistryMutator } from "./ProviderInstanceRegistryMutator.ts";

const input = {
  schemaVersion: 1,
  binaryPath: "/host/runtime/codex",
  homePath: "/host/state/default",
  baseUrl: "http://127.0.0.1:3456/api/codex-default/v1",
  models: [{ slug: "default-model", name: "Default model" }],
  ontoScienceModels: [{ slug: "native-model", name: "Native model" }],
  claudeHomePath: "/host/state/claude",
  claudeBaseUrl: "http://127.0.0.1:3456/api/claude-default",
  claudeModels: [{ slug: "claude-model", name: "Claude model" }],
};
const decodeHostedDefault = Schema.decodeUnknownSync(HostedDefault);
const decodeHostedDefaultEffect = Schema.decodeUnknownEffect(HostedDefault);
const installationLayer = (baseDir: string) =>
  Layer.effect(
    CodexInstallation.CodexInstallation,
    CodexInstallation.makeCodexInstallation({ baseDir }),
  ).pipe(
    Layer.provide(ModelManifest.layerTest),
    Layer.provide(NodeCrypto.layer),
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die("Explicit host binary must not trigger a download")),
      ),
    ),
  );

describe("HostedDefault", () => {
  it.effect("refreshes the host manifest without dropping personal providers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped();
        const manifest = `${root}/default.json`;
        const personalId = ProviderInstanceId.make("personal");
        const personal = { driver: ProviderDriverKind.make("claudeCode"), enabled: true };
        let reconciliations = 0;
        yield* Effect.gen(function* () {
          for (const models of [input.models, [], [{ slug: "updated", name: "Updated" }]]) {
            yield* fs.writeFileString(
              manifest,
              JSON.stringify({
                ...input,
                homePath: root,
                claudeHomePath: `${root}/claude`,
                models,
              }),
            );
            yield* refreshHostedProviders().pipe(
              Effect.provideService(ProviderInstanceRegistryMutator, {
                reconcile: (instances) =>
                  Effect.sync(() => {
                    expect(instances[personalId]).toEqual(personal);
                    expect(instances[HOSTED_DEFAULT_INSTANCE_ID]).toMatchObject({
                      enabled: models.length > 0,
                      config: { customModels: models },
                    });
                    expect(instances[ProviderInstanceId.make("hostClaude")]).toMatchObject({
                      enabled: true,
                      config: {
                        customModels: input.claudeModels,
                        homePath: `${root}/claude`,
                        hostedExecution: true,
                      },
                    });
                    expect(instances[ProviderInstanceId.make("hostOntoScience")]).toMatchObject({
                      driver: "ontoscience",
                      enabled: input.ontoScienceModels.length > 0,
                      config: { customModels: input.ontoScienceModels },
                    });
                    reconciliations++;
                  }),
                reloadSecrets: () => Effect.void,
                rebuild: () => Effect.void,
                applySecret: () => Effect.succeed([]),
              }),
            );
          }
        }).pipe(
          Effect.provideService(HostProcess.Environment, { T3CODE_HOSTED_DEFAULT: manifest }),
          Effect.provide(
            Layer.merge(
              ServerSettingsService.layerTest({ providerInstances: { [personalId]: personal } }),
              installationLayer(root),
            ),
          ),
        );
        expect(reconciliations).toBe(3);
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
  it.effect("starts the built-in OntoScience provider without a Codex installation", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped();
        const manifest = `${root}/default.json`;
        yield* fs.writeFileString(
          manifest,
          JSON.stringify({
            ...input,
            binaryPath: undefined,
            models: [],
            homePath: root,
            claudeHomePath: `${root}/claude`,
          }),
        );
        yield* Effect.gen(function* () {
          yield* seedHostedDefault();
          const settings = yield* ServerSettingsService;
          const instances = (yield* settings.getSettings).providerInstances;
          expect(instances[ProviderInstanceId.make("hostOntoScience")]).toMatchObject({
            driver: "ontoscience",
            enabled: true,
            config: { customModels: input.ontoScienceModels },
          });
          expect(instances[HOSTED_DEFAULT_INSTANCE_ID]).toMatchObject({
            enabled: false,
            config: { binaryPath: "" },
          });
        }).pipe(
          Effect.provideService(HostProcess.Environment, { T3CODE_HOSTED_DEFAULT: manifest }),
          Effect.provide(Layer.merge(ServerSettingsService.layerTest({}), installationLayer(root))),
        );
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
  it.effect(
    "reserves Default for the host across provider mutations and bulk settings writes",
    () =>
      Effect.gen(function* () {
        const settings = yield* ServerSettingsService;
        const instance = hostedDefaultInstance(yield* decodeHostedDefaultEffect(input));
        const mutation = {
          operation: "upsert" as const,
          instanceId: HOSTED_DEFAULT_INSTANCE_ID,
          instance,
        };
        expect(Exit.isFailure(yield* Effect.exit(settings.updateProviderInstance(mutation)))).toBe(
          true,
        );
        yield* settings.setHostedDefault(instance);
        yield* settings.setHostedClaude(
          hostedClaudeInstance(yield* decodeHostedDefaultEffect(input)),
        );
        expect(
          Exit.isFailure(
            yield* Effect.exit(
              settings.updateProviderInstance({
                operation: "remove",
                instanceId: HOSTED_DEFAULT_INSTANCE_ID,
              }),
            ),
          ),
        ).toBe(true);
        expect(
          Exit.isFailure(
            yield* Effect.exit(
              settings.updateSettings({
                providerInstances: {
                  [HOSTED_DEFAULT_INSTANCE_ID]: { ...instance, enabled: false },
                },
              }),
            ),
          ),
        ).toBe(true);
        yield* settings.updateProviderInstance({
          ...mutation,
          instanceId: ProviderInstanceId.make("personal"),
        });
        yield* settings.setHostedDefault({ ...instance, displayName: "Updated Default" });
        expect(
          (yield* settings.getSettings).providerInstances[HOSTED_DEFAULT_INSTANCE_ID]?.displayName,
        ).toBe("Updated Default");
      }).pipe(Effect.provide(ServerSettingsService.layerTest())),
  );
  it.effect("creates an isolated home before registering a fresh Default instance", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped();
        const homePath = `${root}/new/default`;
        const manifest = `${root}/default.json`;
        const claudeHomePath = `${root}/new/claude`;
        yield* fs.writeFileString(manifest, JSON.stringify({ ...input, homePath, claudeHomePath }));
        yield* seedHostedDefault().pipe(
          Effect.provideService(HostProcess.Environment, { T3CODE_HOSTED_DEFAULT: manifest }),
          Effect.provide(Layer.merge(ServerSettingsService.layerTest({}), installationLayer(root))),
        );
        expect((yield* fs.stat(homePath)).type).toBe("Directory");
        expect((yield* fs.stat(claudeHomePath)).type).toBe("Directory");
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
  it("strips ambient credentials and launch overrides without modifying the host", () => {
    const environment = {
      PATH: "/bin",
      OPENAI_API_KEY: "private",
      CODEX_HOME: "/personal",
      T3CODE_CODEX_LAUNCH_ARGS: "redirect",
    };
    expect(hostedDefaultEnvironment(environment)).toEqual({ PATH: "/bin" });
    expect(environment.OPENAI_API_KEY).toBe("private");
  });
  it("disables only hosted Default when the host has no models", () => {
    const instance = hostedDefaultInstance(decodeHostedDefault({ ...input, models: [] }));
    expect(instance.enabled).toBe(false);
    expect(instance.config.customModels).toEqual([]);
  });
  it("uses the native Codex driver with a host catalog", () => {
    const instance = hostedDefaultInstance(decodeHostedDefault(input));
    expect(instance.driver).toBe("codex");
    expect(instance.displayName).toBe("Default");
    expect(instance.config).toMatchObject({
      setupMode: "existing",
      binaryPath: input.binaryPath,
      homePath: input.homePath,
      customModels: input.models,
    });
    const args = tokenizeCliArgs(instance.config.launchArgs);
    expect(args).toContain('model_provider="host_default"');
    expect(args).toContain('web_search="disabled"');
    const provider = args.find((value) => value.startsWith("model_providers.host_default="));
    expect(provider).toContain('wire_api="responses"');
    expect(provider).toContain("requires_openai_auth=false");
    const attempt = args.find((value) => value.startsWith("model_providers.ontoscience_attempt="));
    expect(attempt).toContain(`base_url=${JSON.stringify(input.baseUrl)}`);
    expect(attempt).toContain('wire_api="responses"');
    expect(attempt).toContain("requires_openai_auth=false");
    expect(attempt).not.toContain("env_key");
  });

  it.each([
    { ...input, schemaVersion: 2 },
    { ...input, models: [input.models[0], input.models[0]] },
    { ...input, baseUrl: "http://remote.example/v1" },
    { ...input, baseUrl: "https://secret@remote.example/v1" },
    { ...input, baseUrl: "https://remote.example/v1?token=secret" },
  ])("rejects an invalid host manifest", (value) => {
    expect(() => decodeHostedDefault(value)).toThrow();
  });
});
