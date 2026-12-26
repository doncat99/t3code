import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  getDefaultProviderInstanceModel,
  isProviderInstancePickerVisible,
  isProviderInstancePickerReady,
  resolveDefaultProviderModelSelection,
  resolveProviderInstanceInitials,
  resolveSelectableProviderInstance,
} from "./providerInstances";

function provider(input: {
  provider: ProviderDriverKind;
  instanceId: string;
  enabled?: boolean;
  availability?: ServerProvider["availability"];
  displayName?: string;
  accentColor?: string;
  status?: ServerProvider["status"];
  models?: ServerProvider["models"];
  supportsTextGeneration?: boolean;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: input.provider,
    ...(input.supportsTextGeneration === undefined
      ? {}
      : { supportsTextGeneration: input.supportsTextGeneration }),
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    enabled: input.enabled ?? true,
    installed: true,
    version: null,
    status: input.status ?? "ready",
    ...(input.availability ? { availability: input.availability } : {}),
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: input.models ?? [],
    slashCommands: [],
    skills: [],
  };
}

it("keeps host-injected execution under one logical Codex or Claude picker entry", () => {
  const [hostedDefault] = deriveProviderInstanceEntries([
    provider({ provider: ProviderDriverKind.make("codex"), instanceId: "hostDefault" }),
  ]);
  expect(hostedDefault).toBeDefined();
  expect(hostedDefault?.instanceId).toBe(ProviderInstanceId.make("hostDefault"));
  expect(isProviderInstancePickerVisible(hostedDefault!)).toBe(false);
  expect(isProviderInstancePickerVisible(hostedDefault!, true)).toBe(true);
  const [hostedClaude] = deriveProviderInstanceEntries([
    provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: "hostClaude" }),
  ]);
  expect(hostedClaude?.instanceId).toBe(ProviderInstanceId.make("hostClaude"));
  expect(isProviderInstancePickerVisible(hostedClaude!)).toBe(false);
  expect(isProviderInstancePickerVisible(hostedClaude!, true)).toBe(true);
  const [hostedOntoScience] = deriveProviderInstanceEntries([
    provider({ provider: ProviderDriverKind.make("ontoscience"), instanceId: "hostOntoScience" }),
  ]);
  expect(isProviderInstancePickerVisible(hostedOntoScience!)).toBe(false);
  expect(isProviderInstancePickerVisible(hostedOntoScience!, true)).toBe(true);
});

it("keeps a disabled hosted source unavailable in its own logical provider", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "hostDefault",
      models: [model("available-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "hostClaude",
      enabled: false,
      models: [model("unavailable-model")],
    }),
  ]);
  expect(entries).toHaveLength(2);
  expect(entries[0]?.models.map((entry) => entry.slug)).toEqual(["available-model"]);
  expect(entries[1]).toMatchObject({ displayName: "Claude", enabled: false });
});

it("keeps OntoScience separate from Codex and Claude model groups", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "hostDefault",
      displayName: "Default",
      models: [model("responses-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "hostClaude",
      displayName: "OntoScience",
      models: [model("tool-use-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("ontoscience"),
      instanceId: "hostOntoScience",
      displayName: "OntoScience",
      models: [model("builtin-model")],
    }),
    provider({ provider: ProviderDriverKind.make("codex"), instanceId: "codex" }),
    provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: "claudeAgent" }),
  ]);

  expect(entries.map((entry) => entry.instanceId)).toEqual([
    ProviderInstanceId.make("hostDefault"),
    ProviderInstanceId.make("hostClaude"),
    ProviderInstanceId.make("hostOntoScience"),
  ]);
  expect(entries.map((entry) => entry.displayName)).toEqual(["Codex", "Claude", "OntoScience"]);
  expect(entries[0]?.models.map((entry) => entry.slug)).toEqual(["responses-model"]);
  expect(entries[1]?.models.map((entry) => entry.slug)).toEqual(["tool-use-model"]);
  expect(entries[2]?.models.map((entry) => entry.slug)).toEqual(["builtin-model"]);
});

it("preserves custom instance identity and its models when no hosted source is active", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "codex",
      models: [model("codex-work")],
    }),
    provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "codexPersonal",
      models: [model("codex-personal")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "claudeAgent",
      models: [model("claude-work")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "claudePersonal",
      models: [model("claude-personal")],
    }),
  ]);

  expect(entries.map((entry) => entry.instanceId)).toEqual([
    ProviderInstanceId.make("codex"),
    ProviderInstanceId.make("codexPersonal"),
    ProviderInstanceId.make("claudeAgent"),
    ProviderInstanceId.make("claudePersonal"),
  ]);
  expect(entries.map((entry) => entry.models.map((item) => item.slug))).toEqual([
    ["codex-work"],
    ["codex-personal"],
    ["claude-work"],
    ["claude-personal"],
  ]);
});

it("routes managed Claude to the broker even when native Claude is ready", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "claudeAgent",
      models: [model("local-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "hostClaude",
      models: [model("managed-model")],
    }),
  ]);
  expect(entries).toHaveLength(1);
  expect(entries[0]?.instanceId).toBe(ProviderInstanceId.make("hostClaude"));
  expect(entries[0]?.snapshot.instanceId).toBe(ProviderInstanceId.make("hostClaude"));
  expect(entries[0]?.models.map((item) => item.slug)).toEqual(["managed-model"]);
});

it("uses local authentication and models when the managed source is disabled", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "hostClaude",
      enabled: false,
      models: [model("managed-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "claudeAgent",
      models: [model("local-model")],
    }),
  ]);
  expect(entries[0]?.instanceId).toBe(ProviderInstanceId.make("claudeAgent"));
  expect(entries[0]?.models.map((item) => item.slug)).toEqual(["local-model"]);
});

it("keeps a failed managed source visible without changing credential sources", () => {
  const entries = deriveProviderInstanceEntries([
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "claudeAgent",
      models: [model("local-model")],
    }),
    provider({
      provider: ProviderDriverKind.make("claudeAgent"),
      instanceId: "hostClaude",
      status: "error",
      models: [],
    }),
  ]);
  expect(entries[0]?.instanceId).toBe(ProviderInstanceId.make("hostClaude"));
  expect(entries[0]?.status).toBe("error");
  expect(entries[0]?.models).toEqual([]);
});

const model = (slug: string, isCustom = false, isDefault = false) => ({
  slug,
  name: slug,
  isCustom,
  ...(isDefault ? { isDefault: true } : {}),
  capabilities: {},
});

describe("isProviderInstancePickerReady", () => {
  it("rejects a disabled instance even while its last probe status is ready", () => {
    const [entry] = deriveProviderInstanceEntries([
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: "codex",
        enabled: false,
      }),
    ]);

    expect(entry?.status).toBe("ready");
    expect(entry && isProviderInstancePickerReady(entry)).toBe(false);
  });

  it("offers a warning provider's models on its usable sub-providers only", () => {
    const backendModel = (slug: string, subProvider: string) => ({ ...model(slug), subProvider });
    const fx = (models: ServerProvider["models"]) => ({
      ...provider({
        provider: ProviderDriverKind.make("fx"),
        instanceId: "fx",
        status: "warning",
        models,
      }),
      subProviders: [
        { name: "Gateway" },
        { name: "Codex", unavailableReason: "Signed out. Run `fx login codex` on this machine." },
      ],
    });
    const ready = (snapshot: ServerProvider) =>
      deriveProviderInstanceEntries([snapshot]).map(isProviderInstancePickerReady)[0];

    expect(
      ready(fx([model("default", false, true), backendModel("openai/gpt-5.5", "Gateway")])),
    ).toBe(true);
    expect(ready(fx([model("default", false, true), backendModel("gpt-5.5", "Codex")]))).toBe(
      false,
    );
  });

  it("keeps offering the models a refresh retained when the catalog did not arrive in time", () => {
    const [entry] = deriveProviderInstanceEntries([
      {
        ...provider({
          provider: ProviderDriverKind.make("codex"),
          instanceId: "codex",
          status: "warning",
          models: [model("gpt-5.5", false, true), model("gpt-5.4")],
        }),
        message: "Codex did not return its model catalog in time.",
      },
    ]);

    expect(entry && isProviderInstancePickerReady(entry)).toBe(true);
    expect(
      entry && isProviderInstancePickerReady({ ...entry, models: [model("bailian", true)] }),
    ).toBe(true);
    expect(entry && isProviderInstancePickerReady({ ...entry, models: [] })).toBe(false);
  });

  it("offers a failed provider's models only while the server marks them retained", () => {
    const failed = provider({
      provider: ProviderDriverKind.make("codex"),
      instanceId: "codex",
      status: "error",
      models: [model("gpt-5.5", false, true)],
    });
    const ready = (snapshot: ServerProvider) =>
      deriveProviderInstanceEntries([snapshot]).map(isProviderInstancePickerReady)[0];

    expect(ready({ ...failed, modelsRetained: true })).toBe(true);
    expect(ready(failed)).toBe(false);
    expect(ready({ ...failed, status: "warning", auth: { status: "unknown" } })).toBe(false);
  });
});

describe("applyProviderInstanceSettings", () => {
  it("uses settings when a streamed snapshot still reports a disabled default as enabled", () => {
    const entries = deriveProviderInstanceEntries([
      provider({ provider: ProviderDriverKind.make("codex"), instanceId: "codex" }),
    ]);
    const [entry] = applyProviderInstanceSettings(
      entries,
      {
        providerInstances: {
          [ProviderInstanceId.make("codex")]: {
            driver: ProviderDriverKind.make("codex"),
            enabled: false,
          },
        },
        projectSettingsOverrides: {},
      },
      null,
    );

    expect(entry?.enabled).toBe(false);
  });
});

describe("resolveSelectableProviderInstance", () => {
  it("falls back to the first enabled and available instance", () => {
    const disabled = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claudeAgent");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: disabled,
        enabled: false,
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: fallback }),
    ];

    expect(resolveSelectableProviderInstance(providers, disabled)).toBe(fallback);
  });

  it("prefers a ready instance over an enabled one whose driver cannot start", () => {
    const notInstalled = ProviderInstanceId.make("codex");
    const ready = ProviderInstanceId.make("claudeAgent");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: notInstalled,
        status: "error",
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: ready }),
    ];

    expect(resolveSelectableProviderInstance(providers, undefined)).toBe(ready);
  });

  it("keeps a requested instance even when its probe errored", () => {
    const requested = ProviderInstanceId.make("codex");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: requested,
        status: "error",
      }),
      provider({ provider: ProviderDriverKind.make("claudeAgent"), instanceId: "claudeAgent" }),
    ];

    expect(resolveSelectableProviderInstance(providers, requested)).toBe(requested);
  });

  // regression: #4117 users without Codex got a broken default provider
  it("does not invent an errored instance as a new-user default", () => {
    const notInstalled = ProviderInstanceId.make("codex");
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: notInstalled,
        status: "error",
      }),
    ];

    expect(resolveSelectableProviderInstance(providers, undefined)).toBeUndefined();
  });
});

describe("getDefaultProviderInstanceModel", () => {
  it("uses the merged logical provider models", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("openai/gpt-5.5", true), model("claude-opus-4-8")],
      }),
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudePersonal",
        models: [model("claude-sonnet-5")],
      }),
    ];

    expect(getDefaultProviderInstanceModel(providers, ProviderInstanceId.make("claudeAgent"))).toBe(
      "claude-opus-4-8",
    );
  });

  it("honors the instance's declared default before model-list order", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-sonnet-5"), model("claude-opus-4-8", false, true)],
      }),
    ];

    expect(getDefaultProviderInstanceModel(providers, ProviderInstanceId.make("claudeAgent"))).toBe(
      "claude-opus-4-8",
    );
  });
});

describe("resolveDefaultProviderModelSelection", () => {
  // regression: #4117 users without Codex got a broken default provider
  it.each([["codex", "codex", "gpt-5.6"]])(
    "uses the only available %s instance",
    (driver, instanceId, modelSlug) => {
      const providers = [
        provider({
          provider: ProviderDriverKind.make(driver),
          instanceId,
          models: [model(modelSlug, false, true)],
        }),
      ];

      expect(resolveDefaultProviderModelSelection(providers, null)).toEqual({
        instanceId,
        model: modelSlug,
      });
    },
  );

  it("preserves a valid stored selection including its options", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-opus-4-8")],
      }),
    ];
    const stored = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "custom-model",
      options: [{ id: "effort", value: "high" }],
    };

    expect(resolveDefaultProviderModelSelection(providers, stored)).toBe(stored);
  });

  it("replaces a stale stored instance with the first ready instance and its model", () => {
    const providers = [
      provider({
        provider: ProviderDriverKind.make("codex"),
        instanceId: "codex",
        status: "warning",
        models: [model("gpt-5.6")],
      }),
      provider({
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: "claudeAgent",
        models: [model("claude-opus-4-8", false, true)],
      }),
    ];

    expect(
      resolveDefaultProviderModelSelection(providers, {
        instanceId: ProviderInstanceId.make("removed-provider"),
        model: "stale-model",
      }),
    ).toEqual({ instanceId: "claudeAgent", model: "claude-opus-4-8" });
  });

  it("returns no selection for empty, disabled, unavailable, or error-only profiles", () => {
    expect(resolveDefaultProviderModelSelection([], null)).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            enabled: false,
          }),
        ],
        null,
      ),
    ).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            availability: "unavailable",
          }),
        ],
        null,
      ),
    ).toBeNull();
    expect(
      resolveDefaultProviderModelSelection(
        [
          provider({
            provider: ProviderDriverKind.make("codex"),
            instanceId: "codex",
            status: "error",
          }),
        ],
        null,
      ),
    ).toBeNull();
  });
});

describe("resolveProviderInstanceInitials", () => {
  const acpInstance = (instanceId: string, displayName: string) =>
    provider({ provider: ProviderDriverKind.make("acpRegistry"), instanceId, displayName });

  it("tells same-logo siblings apart by the words that differ", () => {
    const entries = deriveProviderInstanceEntries([
      acpInstance("acpRegistry_owen", "Job Harness · Owen"),
      acpInstance("acpRegistry_angel", "Job Harness · Angel"),
    ]);

    expect(entries.map((entry) => resolveProviderInstanceInitials(entry, entries))).toEqual([
      "OW",
      "AN",
    ]);
  });

  it("gives two groups of colliding siblings different pairs", () => {
    const entries = deriveProviderInstanceEntries([
      acpInstance("acpRegistry_job_owen", "Job Harness · Owen"),
      acpInstance("acpRegistry_job_angel", "Job Harness · Angel"),
      acpInstance("acpRegistry_build_owen", "Build Harness · Owen"),
      acpInstance("acpRegistry_build_angel", "Build Harness · Angel"),
    ]);

    expect(entries.map((entry) => resolveProviderInstanceInitials(entry, entries))).toEqual([
      "OW",
      "AN",
      "BO",
      "BA",
    ]);
  });
});
