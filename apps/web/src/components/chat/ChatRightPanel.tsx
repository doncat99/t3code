/* oxlint-disable shadcn/no-unknown-classes -- t3-native-workbench is the embedding CSS scope marker, not a Tailwind utility. */
import { createPortal } from "react-dom";
import { useEffect } from "react";
import { readWorkbenchHost } from "../../workbenchHost";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";

type ChatRightPanelProps = Omit<RightPanelTabsProps, "mode" | "inlineSize" | "maximized"> & {
  readonly onSetOpen: (open: boolean) => void;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

/**
 * The right panel, inline beside the chat column or as a sheet on narrow
 * layouts. Its width follows a resize drag every frame, so the width state
 * lives here rather than in ChatView.
 */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const {
    sheet,
    onSetOpen,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    ...tabs
  } = props;
  const host = readWorkbenchHost();
  const hostPanel = host?.getRegionContainer?.("panel");
  const inlineSize = usePreviewPanelInlineSize({
    enabled: !hostPanel,
    container: workspaceLayoutElement,
    widthStorageKey,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes the external embedding host panel region with native mounted panel state.
  useEffect(() => {
    if (hostPanel) host?.onPanelStateChange?.({ open: tabs.open === true, maximized }, onSetOpen);
  }, [host, hostPanel, tabs.open, maximized, onSetOpen]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes the external embedding host panel region with native mounted panel state.
  useEffect(
    () => () => {
      if (hostPanel) host?.onPanelStateChange?.({ open: false, maximized: false }, () => {});
    },
    [host, hostPanel],
  );
  if (hostPanel) {
    return createPortal(
      <div className="t3-native-workbench h-full min-h-0 w-full">
        <RightPanelTabs
          {...tabs}
          mode="embedded"
          inlineSize={{ ...inlineSize, observeRow: () => () => {} }}
          maximized={maximized}
          layoutControls={layoutControls}
        />
      </div>,
      hostPanel,
    );
  }
  if (!sheet) {
    return <RightPanelTabs {...tabs} mode="inline" maximized={maximized} inlineSize={inlineSize} />;
  }
  return (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
      />
    </RightPanelSheet>
  );
}
