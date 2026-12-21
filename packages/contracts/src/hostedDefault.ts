import * as Schema from "effect/Schema";
import { CustomModelEntry } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const NonEmpty = Schema.String.check(
  Schema.isMinLength(1),
  Schema.makeFilter((value) => value === value.trim() && value.length > 0),
);
const GatewayUrl = NonEmpty.check(
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" ||
          (url.protocol === "http:" &&
            ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  }),
);

export const HostedDefault = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  binaryPath: Schema.optional(NonEmpty),
  homePath: NonEmpty,
  baseUrl: GatewayUrl,
  models: Schema.Array(CustomModelEntry).check(
    Schema.makeFilter(
      (models) =>
        new Set(models.map((model) => (typeof model === "string" ? model : model.slug))).size ===
        models.length,
    ),
  ),
  ontoScienceModels: Schema.Array(CustomModelEntry).check(
    Schema.makeFilter(
      (models) => new Set(models.map((model) => model.slug)).size === models.length,
    ),
  ),
  claudeHomePath: NonEmpty,
  claudeBaseUrl: GatewayUrl,
  claudeModels: Schema.Array(CustomModelEntry).check(
    Schema.makeFilter(
      (models) =>
        new Set(models.map((model) => (typeof model === "string" ? model : model.slug))).size ===
        models.length,
    ),
  ),
  mcp: Schema.optional(
    Schema.Struct({
      command: NonEmpty,
      args: Schema.Array(Schema.String),
    }),
  ),
});

export const HOSTED_DEFAULT_INSTANCE_ID = ProviderInstanceId.make("hostDefault");
export const HOSTED_CLAUDE_INSTANCE_ID = ProviderInstanceId.make("hostClaude");

export const HOSTED_ONTOSCIENCE_INSTANCE_ID = ProviderInstanceId.make("hostOntoScience");
