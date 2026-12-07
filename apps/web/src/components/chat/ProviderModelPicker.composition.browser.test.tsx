import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { configureWorkbenchHost } from "../../workbenchHost";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex");

function Picker({ keybindings = [] }: { keybindings?: ResolvedKeybindingsConfig }) {
  const [model, setModel] = useState("original");
  return (
    <>
      <output aria-label="Selected model">{model}</output>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={deriveProviderInstanceEntries([
          {
            instanceId,
            driver: ProviderDriverKind.make("codex"),
            enabled: true,
            installed: true,
            version: null,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: "2026-01-01T00:00:00.000Z",
            models: [],
            slashCommands: [],
            skills: [],
          },
        ])}
        keybindings={keybindings}
        modelOptionsByInstance={
          new Map([
            [
              instanceId,
              [
                { slug: "original", name: "Original model" },
                { slug: "target", name: "Target model" },
              ],
            ],
          ])
        }
        triggerAriaLabel="Choose model"
        onInstanceModelChange={(_, selected) => setModel(selected)}
      />
    </>
  );
}

function HostedPicker({ showDetails = false }: { showDetails?: boolean }) {
  const hostDefaultId = ProviderInstanceId.make("hostDefault");
  const entries = deriveProviderInstanceEntries([
    {
      instanceId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: hostDefaultId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Default",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
    },
  ]);
  return (
    <ProviderModelPicker
      environmentId={null}
      activeInstanceId={instanceId}
      model="codex-model"
      lockedProvider={null}
      instanceEntries={entries}
      modelOptionsByInstance={
        new Map([
          [
            instanceId,
            [
              {
                slug: "codex-model",
                name: "Codex model",
                details: {
                  contextWindowTokens: 1_050_000,
                  description: "Factual model description",
                  abilities: ["vision", "toolUse"],
                  reasoningLevels: ["none", "max"],
                  verbosityLevels: ["low", "high"],
                },
              },
            ],
          ],
          [hostDefaultId, [{ slug: "default-model", name: "Default model" }]],
        ])
      }
      triggerAriaLabel="Choose hosted model"
      {...(showDetails ? { effortColumn: <div>Native model controls</div> } : {})}
      onInstanceModelChange={() => {}}
    />
  );
}

it("shows model details as rows and keeps native configuration in its own disclosure", async () => {
  await using _screen = await render(<HostedPicker showDetails />);
  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByText("1.05M tokens")).toBeVisible();
  await expect.element(page.getByText("Factual model description")).toBeVisible();
  await expect.element(page.getByText("Context Length", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Abilities", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Reasoning intensity")).not.toBeInTheDocument();
  await expect.element(page.getByText("Native model controls")).not.toBeVisible();
  await page.getByText("Model Config", { exact: true }).click();
  await expect.element(page.getByText("Native model controls")).toBeVisible();
  await page.getByText("Model Config", { exact: true }).click();
  await expect.element(page.getByText("Native model controls")).not.toBeVisible();
  await expect.element(page.getByText("vision", { exact: true })).toBeInTheDocument();
});

it("keeps composition keys out of model selection and dismissal", async () => {
  await using screen = await render(<Picker />);
  await page.getByRole("button", { name: "Choose model" }).click();
  const search = page.getByPlaceholder("Search models...");
  await search.fill("Target");
  await expect.element(page.getByRole("option", { name: /Target model/ })).toBeVisible();

  for (const nativeEvent of [{ isComposing: true }, { keyCode: 229 }]) {
    for (const key of ["Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", {
        key,
        ...nativeEvent,
        bubbles: true,
        cancelable: true,
      });
      await act(() => search.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(search).toBeVisible();
      await expect
        .element(screen.getByRole("status", { name: "Selected model" }))
        .toHaveTextContent("original");
    }
  }

  await userEvent.keyboard("{Enter}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("status", { name: "Selected model" }))
    .toHaveTextContent("target");
  await page.getByRole("button", { name: "Choose model" }).click();
  await expect.element(search).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
});

it("leads with the host Default catalog and keeps the trigger free of instance badges", async () => {
  configureWorkbenchHost({
    httpBaseUrl: "http://127.0.0.1:13775",
    wsBaseUrl: "ws://127.0.0.1:13775",
    branding: { appName: "OntoScience", markUrl: "/branding/ontoscience-symbol.svg" },
    readBearerToken: async () => "token",
  });
  await using screen = await render(<HostedPicker />);

  expect(
    screen.container.querySelector(
      "[data-chat-provider-model-picker-icon] [data-provider-accent-color] > span[aria-hidden='true']",
    ),
  ).toBeNull();

  await page.getByRole("button", { name: "Choose hosted model" }).click();
  await expect.element(page.getByRole("option", { name: /Default model/ })).toBeVisible();
  expect(page.getByRole("button", { name: "Favorites" }).elements()).toHaveLength(0);

  const providers = screen.container.ownerDocument.querySelectorAll(
    "[data-model-picker-sidebar='true'] [data-model-picker-provider]",
  );
  expect(providers).toHaveLength(2);
  expect(providers[0]?.getAttribute("data-model-picker-provider")).toBe("hostDefault");
  expect(providers[0]?.querySelector("img")?.getAttribute("src")).toBe(
    "/branding/ontoscience-symbol.svg",
  );

  await page.getByRole("button", { name: "Codex" }).click();
  await expect.element(page.getByRole("option", { name: /Codex model/ })).toBeVisible();
});
