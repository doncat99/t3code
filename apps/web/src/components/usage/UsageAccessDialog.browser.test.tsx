import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  mutateProviderInstance: vi.fn(),
  updateSettings: vi.fn(),
  config: null as unknown,
}));

vi.mock(import("../../workbenchHost"), async (original) => ({
  ...(await original()),
  readWorkbenchHost: () => ({
    branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
    httpBaseUrl: "http://localhost:3000",
    wsBaseUrl: "ws://localhost:3000",
    readBearerToken: async () => "test-token",
  }),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => state.config) as never,
      mutateProviderInstance: "mutateProviderInstance" as never,
      updateSettings: "updateSettings" as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: "mutateProviderInstance" | "updateSettings") =>
    state[command]) as never,
}));

import { appAtomRegistry } from "../../rpc/atomRegistry";
import type { UsageAccessPrompt } from "@t3tools/client-runtime/state/usage-access";
import { UsageAccessDialog, UsageAccessQuestion } from "./UsageAccessDialog";

const environmentId = EnvironmentId.make("primary");
const prompt = (driver: string): UsageAccessPrompt => ({
  environmentId,
  environmentLabel: "cups",
  instanceId: ProviderInstanceId.make(driver),
  driver: ProviderDriverKind.make(driver),
});

it("says what each agent's access reads and saves only the agents left on", async () => {
  state.config = Atom.make({ settings: { providerInstances: {} } });
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageAccessQuestion prompts={[prompt("claudeAgent"), prompt("codex")]} />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("Session history and sign-in")).toBeVisible();
  await expect.element(screen.getByText("Session history", { exact: true })).toBeVisible();

  await screen.getByRole("switch", { name: /Codex/ }).click();
  await screen.getByRole("button", { name: "Allow", exact: true }).click();
  await vi.waitFor(() => expect(state.mutateProviderInstance).toHaveBeenCalledTimes(2));

  const saved = state.mutateProviderInstance.mock.calls.map(
    ([call]) => call.input.providerInstanceMutation.instance,
  );
  expect(saved).toEqual([
    { driver: "claudeAgent", usageAccess: "allowed" },
    { driver: "codex", usageAccess: "denied" },
  ]);
});

it("keeps managed usage grants separate from provider instances and shows the host brand", async () => {
  state.config = Atom.make({
    settings: { providerInstances: { hostClaude: { driver: "claudeAgent" } } },
  });
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.updateSettings.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageAccessQuestion
        prompts={[{ ...prompt("claudeAgent"), instanceId: ProviderInstanceId.make("hostClaude") }]}
      />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("Usage data from OntoScience")).toBeVisible();
  expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(
    "/branding/ontoscience-symbol.svg",
  );
  await screen.getByRole("button", { name: "Allow", exact: true }).click();
  await vi.waitFor(() => expect(state.updateSettings).toHaveBeenCalledTimes(1));
  expect(state.updateSettings.mock.calls[0]?.[0]).toEqual({
    environmentId,
    input: { patch: { managedUsageAccess: { hostClaude: "allowed" } } },
  });
  expect(state.mutateProviderInstance).not.toHaveBeenCalled();
});

it("reopens a denied managed grant for review and saves its current choice", async () => {
  state.config = Atom.make({
    settings: { providerInstances: { hostClaude: { driver: "claudeAgent" } } },
  });
  state.mutateProviderInstance.mockReset();
  state.updateSettings.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageAccessDialog
        manage
        prompts={[
          {
            ...prompt("claudeAgent"),
            instanceId: ProviderInstanceId.make("hostClaude"),
            access: "denied",
          },
        ]}
        onOpenChange={() => {}}
      />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByRole("switch", { name: "OntoScience" })).not.toBeChecked();
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await vi.waitFor(() => expect(state.updateSettings).toHaveBeenCalledTimes(1));
  expect(state.updateSettings.mock.calls[0]?.[0].input.patch.managedUsageAccess).toEqual({
    hostClaude: "denied",
  });
  expect(state.mutateProviderInstance).not.toHaveBeenCalled();
});
