import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerEffortColumn, describeComposerEffort } from "./ComposerModelEffort";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
            { id: "xhigh", label: "Extra High" },
            { id: "max", label: "Max" },
            { id: "ultra", label: "Ultra" },
          ],
        },
        {
          id: "verbosity",
          label: "Output detail",
          type: "select",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

function traitsInput(
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make("acpRegistry"),
    instanceId: ProviderInstanceId.make("devin"),
    models,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Column() {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const traits = traitsInput(options, (next) => setOptions(next ?? []));
  return (
    <>
      <div
        data-model-picker-effort
        className="w-128 max-w-full p-5"
        style={
          {
            "--primary": "#6a8243",
            "--ring": "#6a8243",
          } as React.CSSProperties
        }
      >
        <ComposerEffortColumn traits={traits} />
      </div>
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("distinguishes unreported reasoning levels from a reported empty list", async () => {
  function EmptyKnownLevels() {
    const traits = traitsInput([], () => undefined);
    return (
      <ComposerEffortColumn
        traits={{
          ...traits,
          models: [{ ...models[0]!, details: { reasoningLevels: [] }, capabilities: null }],
        }}
      />
    );
  }

  const unknownTraits = {
    ...traitsInput([], () => undefined),
    models: [{ ...models[0]!, capabilities: null }],
  };
  await using unknownScreen = await render(<ComposerEffortColumn traits={unknownTraits} />, {
    router: false,
  });
  await expect.element(unknownScreen.getByText("Unavailable", { exact: true })).toBeVisible();

  await using knownScreen = await render(<EmptyKnownLevels />, { router: false });
  await expect.element(knownScreen.getByText("No effort levels", { exact: true })).toBeVisible();
});

it("persists the supported output detail selection through native model options", async () => {
  function OutputDetail() {
    const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
    const traits = traitsInput(options, (next) => setOptions(next ?? []));
    return (
      <>
        <ComposerEffortColumn
          traits={{
            ...traits,
            models: [
              {
                ...models[0]!,
                capabilities: createModelCapabilities({
                  optionDescriptors: [
                    {
                      id: "verbosity",
                      label: "Output detail",
                      type: "select",
                      currentValue: "low",
                      options: [
                        { id: "low", label: "Low", isDefault: true },
                        { id: "high", label: "High" },
                      ],
                    },
                  ],
                }),
              },
            ],
          }}
        />
        <output aria-label="Saved options">{JSON.stringify(options)}</output>
      </>
    );
  }
  await using screen = await render(<OutputDetail />, { router: false });
  const slider = screen.getByRole("slider", { name: "Output detail" });
  await slider.element().focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "high");
  await expect
    .element(screen.getByRole("status", { name: "Saved options" }))
    .toHaveTextContent('[{"id":"verbosity","value":"high"}]');
});

it("draws an agent's reasoning as bars and keeps its mode out of the levels", async () => {
  await page.viewport(720, 400);
  await using screen = await render(<Column />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const levels = screen.getByRole("slider", { name: "Thinking" });
  await expect.element(levels).toHaveAttribute("aria-valuetext", "medium");
  await expect.element(screen.getByRole("radio", { name: "Plan" })).not.toBeInTheDocument();
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(levels).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(levels).toHaveAttribute("aria-valuetext", "high");
  const config = levels.element().closest("details");
  await userEvent.click(screen.getByText("Model Config"));
  expect(config?.open).toBe(false);
  await expect.element(screen.getByText("High · Medium", { exact: true })).toBeVisible();
  await userEvent.click(screen.getByText("Model Config"));
  await expect.element(levels).toBeVisible();
  const track = levels.element().closest(".ant-slider")?.querySelector(".ant-slider-track");
  expect(track).not.toBeNull();
  expect(getComputedStyle(track!).backgroundColor).toBe("rgb(106, 130, 67)");
  const surface = levels.element().closest("[data-model-picker-effort]") as HTMLElement;
  surface.style.setProperty("--primary", "#b66b43");
  await expect.poll(() => getComputedStyle(track!).backgroundColor).toBe("rgb(182, 107, 67)");
  surface.style.setProperty("--primary", "#6a8243");
  await levels.element().focus();
  await userEvent.tab();
  await userEvent.tab();
  await userEvent.keyboard("{ArrowDown}");
  const speed = screen.getByRole("button", { name: "Speed: Standard" });
  await expect.element(speed).toHaveFocus();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitemradio", { name: "Standard" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
  await expect.element(speed).toHaveFocus();

  await userEvent.click(screen.getByText("Auto-approve tools"));
  await expect
    .element(screen.getByRole("switch", { name: "Auto-approve tools" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});
