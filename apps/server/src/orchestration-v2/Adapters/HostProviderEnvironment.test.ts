import { describe, expect, it } from "@effect/vitest";
import { RunAttemptId } from "@t3tools/contracts/baseSchemas";
import { hostProviderEnvironment } from "./HostProviderEnvironment.ts";

describe("host provider child environment", () => {
  it.each(["codex", "claude"] as const)(
    "removes mixed-case %s credentials without changing the parent",
    (provider) => {
      const environment = {
        OpenAi_Api_Key: "native-codex",
        OpenAI_Base_URL: "https://native.example",
        OntoScience_Codex_Attempt_Token: "previous-attempt",
        Anthropic_Auth_Token: "native-claude",
        Anthropic_Base_Url: "https://native.example",
        Claude_Code_Use_Vertex: "1",
      };
      const execution = {
        attemptId: RunAttemptId.make("mixed-case"),
        provider,
        endpoint: "http://127.0.0.1:1234",
        apiKey: "attempt-token",
        model: "selected-model",
      };
      const child = hostProviderEnvironment(environment, execution, provider, execution.attemptId);
      const names =
        provider === "codex"
          ? ["OpenAi_Api_Key", "OpenAI_Base_URL", "OntoScience_Codex_Attempt_Token"]
          : ["Anthropic_Auth_Token", "Anthropic_Base_Url", "Claude_Code_Use_Vertex"];
      for (const name of names) expect(child[name]).toBeUndefined();
      expect(environment.Anthropic_Auth_Token).toBe("native-claude");
      expect(environment.OpenAi_Api_Key).toBe("native-codex");
      expect(
        child[provider === "codex" ? "ONTOSCIENCE_CODEX_ATTEMPT_TOKEN" : "ANTHROPIC_AUTH_TOKEN"],
      ).toBe("attempt-token");
    },
  );

  it("isolates concurrent Claude attempts and removes conflicting native credentials", () => {
    const environment = {
      ANTHROPIC_API_KEY: "native-key",
      CLAUDE_CODE_OAUTH_TOKEN: "native-login",
      CLAUDE_CODE_USE_BEDROCK: "1",
      PATH: "/bin",
    };
    const first = {
      attemptId: RunAttemptId.make("first"),
      provider: "claude" as const,
      endpoint: "http://127.0.0.1:1234",
      apiKey: "first-token",
      model: "first-model",
    };
    const second = { ...first, attemptId: RunAttemptId.make("second"), apiKey: "second-token" };
    const a = hostProviderEnvironment(environment, first, "claude", first.attemptId);
    const b = hostProviderEnvironment(environment, second, "claude", second.attemptId);
    expect(a.ANTHROPIC_AUTH_TOKEN).toBe("first-token");
    expect(b.ANTHROPIC_AUTH_TOKEN).toBe("second-token");
    expect(a.ANTHROPIC_API_KEY).toBeUndefined();
    expect(a.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(a.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(environment.ANTHROPIC_API_KEY).toBe("native-key");
    expect(hostProviderEnvironment(environment, undefined, "claude", first.attemptId)).toBe(
      environment,
    );
    expect(() => hostProviderEnvironment(environment, first, "claude", second.attemptId)).toThrow(
      "Host provider execution does not belong to this attempt.",
    );
    expect(() => hostProviderEnvironment(environment, first, "codex", first.attemptId)).toThrow(
      "Host provider execution does not belong to this attempt.",
    );
  });
});
