import { CustomModelEntry } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { TextGenerationError } from "@t3tools/contracts/git";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { fromRunner } from "@t3tools/provider-core/server/textGenerationOperations";
import { makeOntoScienceAdapterV2 } from "../../orchestration-v2/Adapters/OntoScienceAdapterV2.ts";
import * as ServerConfig from "../../config.ts";

const DRIVER = ProviderDriverKind.make("ontoscience");
const Config = Schema.Struct({ customModels: Schema.Array(CustomModelEntry) });

export const OntoScienceDriver: ProviderDriver<
  typeof Config.Type,
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions
  | FileSystem.FileSystem
  | ServerConfig.ServerConfig
> = {
  driverKind: DRIVER,
  metadata: {
    displayName: "OntoScience",
    supportsMultipleInstances: false,
    hasDefaultInstance: false,
  },
  configSchema: Config,
  defaultConfig: () => ({ customModels: [] }),
  create: Effect.fn("OntoScienceDriver.create")(function* ({
    instanceId,
    displayName,
    enabled,
    config,
  }) {
    const maintenance = makeManualOnlyProviderMaintenanceCapabilities({
      provider: DRIVER,
      packageName: null,
    });
    const snapshot = Effect.sync((): ServerProvider => ({
      instanceId,
      driver: DRIVER,
      displayName: displayName ?? "OntoScience",
      enabled,
      installed: true,
      version: null,
      status: enabled && config.customModels.length > 0 ? "ready" : "disabled",
      auth: { status: enabled ? "authenticated" : "unknown", type: "host-broker" },
      checkedAt: DateTime.formatIso(DateTime.nowUnsafe()),
      supportedRuntimeModes: ["approval-required"],
      supportsConversationRollback: false,
      supportsTextGeneration: false,
      setup: { canAuthenticate: false, canInstall: false },
      models: config.customModels.map((model) => ({
        ...model,
        name: model.name ?? model.slug,
        capabilities: model.capabilities ?? null,
        isCustom: false,
      })),
      slashCommands: [],
      skills: [],
    }));
    const orchestrationAdapter = yield* makeOntoScienceAdapterV2({
      instanceId,
    });
    return {
      instanceId,
      driverKind: DRIVER,
      displayName,
      enabled,
      continuationIdentity: defaultProviderContinuationIdentity({ driverKind: DRIVER, instanceId }),
      snapshot: {
        getSnapshot: snapshot,
        refresh: snapshot,
        streamChanges: Stream.empty,
        resolveMaintenance: () => Effect.succeed(maintenance),
        applyUsageLimits: () => Effect.void,
      },
      orchestrationAdapter,
      textGeneration: fromRunner("OntoScience", ({ operation }) =>
        Effect.fail(
          new TextGenerationError({
            operation,
            detail: "OntoScience requires an authorized chat attempt for model execution.",
          }),
        ),
      ),
    };
  }),
};
