import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderInstanceId,
  type EnvironmentId,
  type ProviderDriverKind,
  type ModelDetails,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { T, Var, useGT, plural, part } from "gt-react";
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { cn } from "~/lib/utils";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { ModelPickerContent, resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { retainedModelWhileProviderLocked } from "./ProviderModelPicker.logic";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ModelChannelIcon } from "./ModelChannelIcon";
import { ModelEsque, getDisplayModelName, getTriggerDisplayModelName } from "./providerIconUtils";
import { shouldShowInstanceBadge, type ProviderInstanceEntry } from "../../providerInstances";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { takeOpenTarget, useComposerMenuProps } from "./composerEventScope";
import { shortcutLabelForCommand } from "../../keybindings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { readWorkbenchHost } from "../../workbenchHost";
import {
  ArrowDownToDot,
  ArrowUpFromDot,
  CircleFadingArrowUp,
  BrainIcon,
  ChevronRightIcon,
  EyeIcon,
  ImageIcon,
  PaperclipIcon,
  WrenchIcon,
} from "lucide-react";

type ModelPricing = NonNullable<ModelDetails["pricing"]>;
type ModelPricingUnit = ModelPricing["units"][number];

const PRICING_UNIT_SUFFIXES: Record<ModelPricingUnit["unit"], string> = {
  image: "/img",
  megapixel: "/MP",
  millionCharacters: "/M chars",
  millionTokens: "/M tokens",
  second: "/s",
  video: "/video",
};

function formatModelPrice(rate: number, currency?: ModelPricing["currency"]): string {
  return new Intl.NumberFormat("en-US", {
    currency: currency ?? "USD",
    currencyDisplay: "narrowSymbol",
    maximumFractionDigits: rate >= 1 ? 2 : 4,
    minimumFractionDigits: rate >= 1 ? 2 : 4,
    style: "currency",
  }).format(rate);
}

const PRICING_UNIT_ORDER: Record<ModelPricingUnit["name"], number> = {
  audioInput: 0,
  audioInput_cacheRead: 2,
  audioOutput: 1,
  imageGeneration: 3,
  imageInput: 0,
  imageInput_cacheRead: 2,
  imageOutput: 1,
  textInput: 0,
  textInput_cacheRead: 2,
  textInput_cacheWrite: 3,
  textOutput: 1,
  videoGeneration: 1,
  videoInput: 0,
};

function modelPricingGroups(pricing: ModelPricing) {
  const groups = new Map<string, ModelPricingUnit[]>();
  for (const unit of pricing.units) {
    const group = unit.name.startsWith("text")
      ? "Text"
      : unit.name.startsWith("image")
        ? "Image"
        : unit.name.startsWith("audio")
          ? "Audio"
          : "Video";
    const units = groups.get(group) ?? [];
    units.push(unit);
    groups.set(group, units);
  }
  for (const units of groups.values()) {
    units.sort((left, right) => PRICING_UNIT_ORDER[left.name] - PRICING_UNIT_ORDER[right.name]);
  }
  return ["Text", "Image", "Audio", "Video"]
    .filter((group) => groups.has(group))
    .map((group) => ({ group, units: groups.get(group)! }));
}

function ModelPricingUnitLabel(props: { name: ModelPricingUnit["name"] }) {
  switch (props.name) {
    case "audioInput":
      return <T>Audio input</T>;
    case "audioInput_cacheRead":
      return <T>Cached audio input</T>;
    case "audioOutput":
      return <T>Audio output</T>;
    case "imageGeneration":
      return <T>Image generation</T>;
    case "imageInput":
      return <T>Image input</T>;
    case "imageInput_cacheRead":
      return <T>Cached image input</T>;
    case "imageOutput":
      return <T>Image output</T>;
    case "textInput":
      return <T>Input</T>;
    case "textInput_cacheRead":
      return <T>Cached input</T>;
    case "textInput_cacheWrite":
      return <T>Cache write</T>;
    case "textOutput":
      return <T>Output</T>;
    case "videoGeneration":
      return <T>Video generation</T>;
    case "videoInput":
      return <T>Video input</T>;
  }
}

function ModelPricingGroupLabel(props: { group: string }) {
  switch (props.group) {
    case "Text":
      return <T>Text</T>;
    case "Image":
      return <T>Image</T>;
    case "Audio":
      return <T>Audio</T>;
    default:
      return <T>Video</T>;
  }
}

const PRICING_UNIT_ICONS: Partial<Record<ModelPricingUnit["name"], typeof ArrowUpFromDot>> = {
  audioInput: ArrowUpFromDot,
  audioInput_cacheRead: CircleFadingArrowUp,
  audioOutput: ArrowDownToDot,
  imageGeneration: ImageIcon,
  imageInput: ArrowUpFromDot,
  imageInput_cacheRead: CircleFadingArrowUp,
  imageOutput: ArrowDownToDot,
  textInput: ArrowUpFromDot,
  textInput_cacheRead: CircleFadingArrowUp,
  textInput_cacheWrite: CircleFadingArrowUp,
  textOutput: ArrowDownToDot,
};

function ModelPricingUnitValue(props: {
  currency?: ModelPricing["currency"];
  unit: ModelPricingUnit;
}) {
  const { unit, currency } = props;
  const suffix = PRICING_UNIT_SUFFIXES[unit.unit];
  if (unit.strategy === "free") return <T>Free</T>;
  if (unit.strategy === "fixed") {
    return (
      <span className="inline-flex items-baseline gap-1">
        {typeof unit.originalRate === "number" && unit.originalRate > unit.rate ? (
          <del className="text-muted-foreground">
            {formatModelPrice(unit.originalRate, currency)}
            {suffix}
          </del>
        ) : null}
        <span>
          {formatModelPrice(unit.rate, currency)}
          {suffix}
        </span>
      </span>
    );
  }
  const rates =
    unit.strategy === "tiered"
      ? unit.tiers.map((tier) => tier.rate)
      : Object.values(unit.lookup.prices).sort((left, right) => left - right);
  const first = rates[0];
  const last = rates.at(-1);
  return (
    <span>
      {typeof first === "number" && typeof last === "number"
        ? `${formatModelPrice(first, currency)} ~ ${formatModelPrice(last, currency)}`
        : "-"}
      {suffix}
    </span>
  );
}

function ModelPricingDetails(props: { pricing: ModelPricing }) {
  const groups = modelPricingGroups(props.pricing);
  const rowClassName = "flex items-center justify-between gap-3 px-2 py-1 text-xs";
  return (
    <details open className="group/pricing px-5 pb-3 text-sm" data-model-pricing>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="h-3.5 w-0.5 rounded-full bg-warning" />
        <T>Pricing</T>
        <span className="ms-auto text-xs group-open/pricing:hidden">
          <T>
            <Var>{groups.reduce((count, group) => count + group.units.length, 0)}</Var> rates
          </T>
        </span>
        <ChevronRightIcon
          aria-hidden="true"
          className="ms-auto size-3.5 group-open/pricing:rotate-90"
        />
      </summary>
      <div className="space-y-1">
        {groups.map(({ group, units }) => (
          <section key={group}>
            {groups.length > 1 ? (
              <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">
                <ModelPricingGroupLabel group={group} />
              </h3>
            ) : null}
            {units.map((unit) => {
              const Icon = PRICING_UNIT_ICONS[unit.name];
              return (
                <div className={rowClassName} key={unit.name}>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
                    {Icon ? <Icon aria-hidden="true" className="size-3.5" /> : null}
                    <ModelPricingUnitLabel name={unit.name} />
                  </span>
                  <div className="min-w-0 text-muted-foreground">
                    <ModelPricingUnitValue currency={props.pricing.currency} unit={unit} />
                  </div>
                </div>
              );
            })}
          </section>
        ))}
        {typeof props.pricing.approximatePricePerImage === "number" ? (
          <div className={rowClassName}>
            <span>
              <T>Approximate image price</T>
            </span>
            <span className="shrink-0 font-medium">
              {formatModelPrice(props.pricing.approximatePricePerImage, props.pricing.currency)}
              /image
            </span>
          </div>
        ) : null}
        {typeof props.pricing.approximatePricePerVideo === "number" ? (
          <div className={rowClassName}>
            <span>
              <T>Approximate video price</T>
            </span>
            <span className="shrink-0 font-medium">
              {formatModelPrice(props.pricing.approximatePricePerVideo, props.pricing.currency)}
              /video
            </span>
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** Holds the page still behind the open picker; its lifetime is the popup element's. */
function lockBackgroundScroll(popup: HTMLElement | null) {
  if (!popup) return;
  const { documentElement, body } = document;
  const previousDocumentOverscrollBehavior = documentElement.style.overscrollBehavior;
  const previousBodyOverflow = body.style.overflow;
  const previousBodyPaddingRight = body.style.paddingRight;
  const scrollbarWidth = window.innerWidth - documentElement.clientWidth;

  documentElement.style.overscrollBehavior = "contain";
  body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }

  const shouldAllowOverlayScroll = (target: EventTarget | null) => {
    return (
      target instanceof Element &&
      target.closest(
        "[data-model-picker-content], [data-model-picker-effort], [data-model-picker-option-menu]",
      )
    );
  };
  const preventBackgroundWheel = (event: WheelEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };
  const preventBackgroundTouchMove = (event: TouchEvent) => {
    if (shouldAllowOverlayScroll(event.target)) {
      return;
    }
    event.preventDefault();
  };

  document.addEventListener("wheel", preventBackgroundWheel, { capture: true, passive: false });
  document.addEventListener("touchmove", preventBackgroundTouchMove, {
    capture: true,
    passive: false,
  });

  return () => {
    document.removeEventListener("wheel", preventBackgroundWheel, { capture: true });
    document.removeEventListener("touchmove", preventBackgroundTouchMove, { capture: true });
    documentElement.style.overscrollBehavior = previousDocumentOverscrollBehavior;
    body.style.overflow = previousBodyOverflow;
    body.style.paddingRight = previousBodyPaddingRight;
  };
}

/** What a docked effort column needs from its picker: the model it serves. */
const DockedPickerContext = createContext<{ modelLabel: string }>({ modelLabel: "" });

export const ProviderModelPicker = memo(function ProviderModelPicker(props: {
  environmentId: EnvironmentId | null;
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  activeProviderIconClassName?: string;
  instanceIndicatorBackground?: string;
  size?: ComposerControlSize;
  compact?: boolean;
  isComposerOwned?: boolean;
  disabled?: boolean;
  terminalOpen?: boolean;
  open?: boolean;
  popupAlign?: "start" | "end";
  triggerClassName?: string;
  triggerLabel?: string;
  triggerAriaLabel?: string;
  onOpenChange?: (open: boolean) => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  /** Shows a + under the provider rail; the picker closes before this runs. */
  onAddProvider?: () => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** Shown after the model name inside the same trigger, such as the effort level. */
  triggerSuffix?: ReactNode;
  /** Names the suffix for the tooltip and screen readers. */
  triggerDetail?: string | null;
  /** Composer shortcuts this trigger answers besides the picker's own. */
  triggerShortcuts?: string;
  /**
   * Docks an effort column beside the list and a footer under both. The popup then stays open
   * until Escape or an outside press, and picking a model moves focus to its levels.
   */
  effortColumn?: ReactNode;
  footer?: ReactNode;
}) {
  const composerFloatingLayerProps = useComposerMenuProps();
  const [uncontrolledIsMenuOpen, setUncontrolledIsMenuOpen] = useState(false);
  const isMenuOpen = props.open ?? uncontrolledIsMenuOpen;
  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models on every open; a parent, a keybinding or the palette can open the picker, so no one handler sees them all
  useEffect(() => {
    if (isMenuOpen) refreshModelCatalog();
  }, [isMenuOpen]);
  const gt = useGT();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  // Touch opens on the popup itself so the on-screen keyboard stays down until the search is tapped.
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const size = props.size ?? "sm";
  const docked = props.effortColumn !== undefined;

  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;

  const activeInstanceId = props.activeInstanceId;
  const selectedInstanceOptions = props.modelOptionsByInstance.get(activeInstanceId) ?? [];
  const selectedModel =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: selectedInstanceOptions,
    }) ??
    retainedModelWhileProviderLocked(activeEntry, props.model) ??
    (activeEntry?.driverKind === "opencode" || activeEntry?.driverKind === "antigravity"
      ? undefined
      : selectedInstanceOptions[0]);
  const triggerTitle = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL
      ? gt`Choose model`
      : props.model || gt`Choose model`;
  const withUnavailable = (model: string, isUnavailable: boolean | undefined) =>
    isUnavailable ? gt`${{ model }} (Unavailable)` : model;
  const triggerLabel = selectedModel
    ? withUnavailable(getDisplayModelName(selectedModel), selectedModel.isUnavailable)
    : triggerTitle;
  const showInstanceBadge =
    activeEntry !== null && shouldShowInstanceBadge(activeEntry, props.instanceEntries);

  const setIsMenuOpen = (open: boolean) => {
    props.onOpenChange?.(open);
    if (props.open === undefined) {
      setUncontrolledIsMenuOpen(open);
    }
  };

  /**
   * Focuses the selected reasoning level, else the first level. With `rows: "any"` it falls back
   * to the column's first enabled option. False when nothing took focus.
   */
  const focusEffort = (rows: "levels" | "any") => {
    const column = popupRef.current?.querySelector("[data-model-picker-effort]");
    const level =
      column?.querySelector<HTMLElement>(
        '[data-effort-level][aria-checked="true"]:not(:disabled)',
      ) ??
      column?.querySelector<HTMLElement>(
        '[role="slider"]:not([aria-disabled="true"]), [data-effort-level]:not(:disabled)',
      );
    // No aria-checked here: an On switch is checked but is not where focus belongs.
    const row =
      level ??
      (rows === "any"
        ? column?.querySelector<HTMLElement>("[data-effort-row]:not(:disabled)")
        : null);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    return row != null;
  };
  const openTarget = (target: "effort" | "permissions") => {
    if (target === "effort") {
      focusEffort("any");
      return;
    }
    popupRef.current
      ?.querySelector<HTMLButtonElement>("[data-composer-permissions-trigger]")
      ?.click();
  };

  const handleInstanceModelChange = (instanceId: ProviderInstanceId, model: string) => {
    if (props.disabled) return;
    props.onInstanceModelChange(instanceId, model);
    if (!docked) {
      setIsMenuOpen(false);
      return;
    }
    // The column renders the new model's levels on commit.
    window.requestAnimationFrame(() => focusEffort("levels"));
  };

  const shortcutLabel = props.keybindings
    ? shortcutLabelForCommand(props.keybindings, "modelPicker.toggle")
    : null;
  const selectedEntries = props.selectedModels?.map((selection) => {
    const entry = props.instanceEntries.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: props.modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return {
      ...selection,
      entry,
      label: model
        ? withUnavailable(getTriggerDisplayModelName(model, entry?.driverKind), model.isUnavailable)
        : selection.model,
      fullLabel: model
        ? withUnavailable(getDisplayModelName(model), model.isUnavailable)
        : selection.model,
    };
  });
  const multipleLabel = selectedEntries
    ? selectedEntries.length === 0
      ? gt`Choose models`
      : selectedEntries.length > 2
        ? gt`${plural(
            { count: selectedEntries.length - 2 },
            {
              one: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
              other: part`${{
                models: selectedEntries
                  .slice(0, 2)
                  .map((selection) => selection.label)
                  .join(", "),
              }}, ${{ count: selectedEntries.length - 2 }} more`,
            },
          )}`
        : selectedEntries.map((selection) => selection.label).join(", ")
    : undefined;
  const allModelNames = selectedEntries
    ? selectedEntries.map((selection) => selection.fullLabel).join(", ") || gt`Choose models`
    : undefined;
  const triggerTooltipContent = [
    props.triggerLabel ?? allModelNames ?? triggerLabel,
    props.triggerDetail,
    shortcutLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  const triggerText = props.triggerLabel ?? multipleLabel ?? triggerTitle;
  const triggerTextProps = {
    className: cn(
      "min-w-0 flex-1 overflow-hidden truncate",
      // Long names such as "Fusion (Claude Opus 5.5 Medium + SWE-2 High)" would push the composer.
      props.isComposerOwned && "max-w-56",
    ),
    "data-chat-provider-model-picker-label": "true",
  } as const;

  const picker = (
    <ModelPickerContent
      searchInputRef={searchInputRef}
      environmentId={props.environmentId}
      workspaceCwd={props.workspaceCwd ?? null}
      activeInstanceId={activeInstanceId}
      model={props.model}
      {...(props.selectedModels !== undefined ? { selectedModels: props.selectedModels } : {})}
      {...(props.onToggleModel
        ? {
            onToggleModel: (instanceId: ProviderInstanceId, model: string) => {
              if (!props.disabled) props.onToggleModel?.(instanceId, model);
            },
          }
        : {})}
      lockedProvider={props.lockedProvider}
      lockedContinuationGroupKey={props.lockedContinuationGroupKey ?? null}
      instanceEntries={props.instanceEntries}
      {...(props.keybindings ? { keybindings: props.keybindings } : {})}
      modelOptionsByInstance={props.modelOptionsByInstance}
      terminalOpen={props.terminalOpen ?? false}
      onRequestClose={() => setIsMenuOpen(false)}
      {...(props.onOpenProviderSetup ? { onOpenProviderSetup: props.onOpenProviderSetup } : {})}
      {...(props.onAddProvider
        ? {
            onAddProvider: () => {
              setIsMenuOpen(false);
              props.onAddProvider?.();
            },
          }
        : {})}
      getModelDisabledReason={(instanceId, model) =>
        props.disabled
          ? gt`Model picker is disabled`
          : (props.getModelDisabledReason?.(instanceId, model) ?? null)
      }
      onInstanceModelChange={handleInstanceModelChange}
      {...(docked
        ? {
            docked,
            onFocusEffort: () => void focusEffort("any"),
            // Inside the fixed height, so switching to or from a ChatGPT plan never resizes it.
            ...(props.selectedModels === undefined
              ? { listFooter: <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} /> }
              : {}),
          }
        : {})}
    />
  );

  return (
    <Popover
      open={isMenuOpen}
      onOpenChange={(open) => {
        if (props.disabled) {
          setIsMenuOpen(false);
          return;
        }
        setIsMenuOpen(open);
      }}
      onOpenChangeComplete={(open) => {
        const target = takeOpenTarget(triggerRef.current);
        if (open && docked && target) openTarget(target);
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            ref={triggerRef}
            aria-label={[
              props.triggerAriaLabel ?? props.triggerLabel ?? allModelNames ?? triggerLabel,
              props.triggerDetail,
            ]
              .filter(Boolean)
              .join(", ")}
            size={size}
            data-chat-provider-model-picker="true"
            data-composer-shortcut={props.triggerShortcuts}
            onClick={(event) => {
              if (!isMenuOpen || !docked) return;
              const target = takeOpenTarget(triggerRef.current);
              if (!target) return;
              // A shortcut aimed at the open picker moves within it instead of closing it.
              (
                event as typeof event & { preventBaseUIHandler?: () => void }
              ).preventBaseUIHandler?.();
              openTarget(target);
            }}
            className={cn(
              "min-w-0 shrink justify-between whitespace-nowrap",
              props.compact
                ? "max-w-42 shrink-0"
                : !props.isComposerOwned && "max-w-48 sm:max-w-56",
              props.triggerClassName,
            )}
            disabled={props.disabled}
          />
        }
      >
        <span
          className={cn("flex min-w-0 flex-1 items-center", size === "xs" ? "gap-1" : "gap-1.5")}
        >
          {selectedEntries && props.triggerLabel === undefined ? (
            <span
              data-chat-provider-model-picker-icon
              className="flex shrink-0 items-center -space-x-1"
              aria-hidden="true"
            >
              {selectedEntries
                .slice(0, 3)
                .map((selection) =>
                  selection.entry ? (
                    <ProviderInstanceIcon
                      key={`${selection.instanceId}:${selection.model}`}
                      driverKind={selection.entry.driverKind}
                      displayName={selection.entry.displayName}
                      accentColor={selection.entry.accentColor}
                      acpRegistryAgentId={selection.entry.acpRegistryAgentId}
                      acpRegistryIconUrl={selection.entry.acpRegistryIconUrl}
                      className="size-4 rounded-full bg-(--chat-composer-glass-surface,var(--background)) ring-2 ring-(--chat-composer-glass-surface,var(--background))"
                      iconClassName="size-4"
                    />
                  ) : null,
                )}
              {selectedEntries.length > 3 ? (
                <span className="relative z-30 flex size-4 items-center justify-center rounded-full bg-(--chat-composer-glass-surface,var(--background)) text-3xs ring-2 ring-(--chat-composer-glass-surface,var(--background))">
                  +{selectedEntries.length - 3}
                </span>
              ) : null}
            </span>
          ) : activeEntry && props.triggerLabel === undefined ? (
            // Narrow compacted composers hide the provider icon before truncating the name.
            <span data-chat-provider-model-picker-icon className="contents">
              {selectedModel?.details?.channel ? (
                <ModelChannelIcon channel={selectedModel.details.channel} />
              ) : (
                <ProviderInstanceIcon
                  driverKind={activeEntry.driverKind}
                  displayName={activeEntry.displayName}
                  accentColor={activeEntry.accentColor}
                  acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                  acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                  showBadge={readWorkbenchHost() === undefined && showInstanceBadge}
                  className="size-4"
                  iconClassName={cn("size-4", props.activeProviderIconClassName)}
                  indicatorBackground={props.instanceIndicatorBackground ?? "var(--contrast-input)"}
                  badgeClassName={cn(
                    "right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs",
                    size === "xs" && "shadow-none",
                  )}
                />
              )}
            </span>
          ) : null}
          {props.isComposerOwned ? (
            <span {...triggerTextProps}>{triggerText}</span>
          ) : (
            <SharedTooltipTrigger
              render={<span {...triggerTextProps} />}
              label={triggerTooltipContent}
            >
              {triggerText}
            </SharedTooltipTrigger>
          )}
          {props.triggerSuffix}
          {selectedModel?.isUnavailable && !selectedEntries && props.triggerLabel === undefined ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </span>
      </PopoverTrigger>
      <PopoverPopup
        {...(props.isComposerOwned ? composerFloatingLayerProps : {})}
        ref={(popup) => {
          popupRef.current = popup;
          const unlock = lockBackgroundScroll(popup);
          return () => {
            popupRef.current = null;
            unlock?.();
          };
        }}
        initialFocus={isCoarsePointer ? popupRef : searchInputRef}
        align={props.popupAlign ?? "start"}
        // Docked, the popup opens above the composer and slides over it when that space is short,
        // so a short window gets its full height (Floating UI sizes to the viewport) instead of a sliver.
        {...(docked
          ? { side: "top" as const, collisionAvoidance: { side: "shift", align: "shift" } as const }
          : {})}
        className="before:hidden"
        padding="none"
        touchBackdrop
      >
        {props.effortColumn ? (
          <DockedPickerContext value={{ modelLabel: triggerTitle }}>
            <div className="flex min-h-0 max-h-(--available-height) flex-col overflow-hidden">
              {/* One fixed height, so a model with more options never resizes the popup. Short
                  windows shrink it and keep the footer. */}
              <div className="flex h-86.5 min-h-0 flex-[0_1_346px] overflow-hidden max-sm:h-auto max-sm:flex-none max-sm:flex-col max-sm:overflow-y-auto">
                {picker}
                <div
                  data-model-picker-effort
                  className="flex min-h-0 w-[410px] flex-col overflow-y-auto sm:shrink-0 border-l border-border/70 bg-popover max-sm:max-h-80 max-sm:w-full max-sm:border-t max-sm:border-l-0"
                  onKeyDown={(event) => {
                    if ((event.target as HTMLElement).closest(".ant-slider")) return;
                    if (event.key !== "ArrowLeft" || event.altKey || event.ctrlKey || event.metaKey)
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    searchInputRef.current?.focus();
                  }}
                >
                  {selectedModel?.details ? (
                    <div className="px-5 pt-3 text-sm" data-model-details>
                      {selectedModel.details.channel ? (
                        <div className="flex min-h-11 items-center gap-2" data-model-channel>
                          <ModelChannelIcon channel={selectedModel.details.channel} />
                          <span className="min-w-0 truncate text-muted-foreground">
                            {selectedModel.details.channel.displayName}
                          </span>
                          <SharedTooltipTrigger
                            render={<span className="ml-auto min-w-0 truncate text-xs" />}
                            label={selectedModel.details.channel.modelId}
                          >
                            {selectedModel.details.channel.modelId}
                          </SharedTooltipTrigger>
                        </div>
                      ) : null}
                      {selectedModel.details.contextWindowTokens ? (
                        <div className="flex min-h-11 items-center justify-between gap-3">
                          <span className="flex items-center gap-2 text-muted-foreground">
                            <span aria-hidden="true" className="h-3.5 w-0.5 rounded-full bg-info" />
                            <T>Context Length</T>
                          </span>
                          <span className="font-medium">
                            {new Intl.NumberFormat(undefined, {
                              notation: "compact",
                              maximumFractionDigits: 2,
                            }).format(selectedModel.details.contextWindowTokens)}{" "}
                            <T>tokens</T>
                          </span>
                        </div>
                      ) : null}
                      {selectedModel.details.abilities?.length ? (
                        <div className="flex min-h-11 items-center justify-between gap-3">
                          <span className="flex items-center gap-2 text-muted-foreground">
                            <span
                              aria-hidden="true"
                              className="h-3.5 w-0.5 rounded-full bg-guest"
                            />
                            <T>Abilities</T>
                          </span>
                          <div className="flex flex-wrap justify-end gap-1">
                            {selectedModel.details.abilities.map((ability) => {
                              const Icon =
                                ability === "vision"
                                  ? EyeIcon
                                  : ability === "files"
                                    ? PaperclipIcon
                                    : ability === "reasoning"
                                      ? BrainIcon
                                      : ["toolUse", "functionCall"].includes(ability)
                                        ? WrenchIcon
                                        : WrenchIcon;
                              return (
                                <SharedTooltipTrigger
                                  key={ability}
                                  render={
                                    <span className="rounded bg-success/10 p-1.5 text-success-foreground">
                                      <Icon className="size-3.5" aria-hidden="true" />
                                      <span className="sr-only">{ability}</span>
                                    </span>
                                  }
                                  label={ability}
                                />
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {selectedModel?.details?.pricing ? (
                    <ModelPricingDetails pricing={selectedModel.details.pricing} />
                  ) : selectedModel ? (
                    <div
                      className="flex min-h-11 items-center justify-between gap-3 px-5 text-sm text-muted-foreground"
                      data-model-pricing
                    >
                      <span className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-3.5 w-0.5 rounded-full bg-warning" />
                        <T>Pricing</T>
                      </span>
                      <span>
                        <T>Unavailable</T>
                      </span>
                    </div>
                  ) : null}
                  <div className="px-5 pb-3">{props.effortColumn}</div>
                  {selectedModel?.details?.description ? (
                    <p className="px-5 pb-3 text-sm text-muted-foreground" data-model-description>
                      {selectedModel.details.description}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="shrink-0" data-model-picker-footer>
                {props.footer}
              </div>
            </div>
          </DockedPickerContext>
        ) : (
          picker
        )}
        {props.selectedModels === undefined && !docked ? (
          <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
});
