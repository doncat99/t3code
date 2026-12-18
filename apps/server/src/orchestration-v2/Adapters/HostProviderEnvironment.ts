import type { ProviderAdapterV2TurnInput } from "@t3tools/provider-core/server/ProviderAdapter";

type Execution = NonNullable<ProviderAdapterV2TurnInput["hostProviderExecution"]>;

export function hostProviderEnvironment(
  environment: NodeJS.ProcessEnv,
  execution: Execution | undefined,
  provider: Execution["provider"],
  attemptId: Execution["attemptId"],
): NodeJS.ProcessEnv {
  if (execution === undefined) return environment;
  if (execution.provider !== provider || execution.attemptId !== attemptId) {
    throw new Error("Host provider execution does not belong to this attempt.");
  }
  const endpoint = new URL(execution.endpoint);
  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    !execution.apiKey ||
    !execution.model
  ) {
    throw new Error("Host provider execution material is invalid.");
  }
  const result = { ...environment };
  const conflicting = new Set(
    provider === "claude"
      ? [
          "ANTHROPIC_API_KEY",
          "ANTHROPIC_AUTH_TOKEN",
          "ANTHROPIC_BASE_URL",
          "ANTHROPIC_MODEL",
          "CLAUDE_CODE_OAUTH_TOKEN",
          "CLAUDE_CODE_USE_BEDROCK",
          "CLAUDE_CODE_USE_VERTEX",
          "CLAUDE_CODE_USE_FOUNDRY",
          "ANTHROPIC_DEFAULT_HAIKU_MODEL",
          "ANTHROPIC_DEFAULT_SONNET_MODEL",
          "ANTHROPIC_DEFAULT_OPUS_MODEL",
        ]
      : ["OPENAI_API_KEY", "OPENAI_BASE_URL", "ONTOSCIENCE_CODEX_ATTEMPT_TOKEN"],
  );
  // Windows resolves environment names without regard to case.
  for (const key of Object.keys(result)) {
    if (conflicting.has(key.toUpperCase())) delete result[key];
  }
  if (provider === "claude") {
    result.ANTHROPIC_BASE_URL = execution.endpoint;
    result.ANTHROPIC_AUTH_TOKEN = execution.apiKey;
    result.ANTHROPIC_MODEL = execution.model;
    result.ANTHROPIC_DEFAULT_HAIKU_MODEL = execution.model;
    result.ANTHROPIC_DEFAULT_SONNET_MODEL = execution.model;
    result.ANTHROPIC_DEFAULT_OPUS_MODEL = execution.model;
  } else {
    result.ONTOSCIENCE_CODEX_ATTEMPT_TOKEN = execution.apiKey;
  }
  return result;
}
