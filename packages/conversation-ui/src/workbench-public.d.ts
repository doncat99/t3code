import type { ComponentType } from "react";
export interface ConversationHostCommand {
  readonly type: "draft" | "send" | "stop";
  readonly threadId: string;
  readonly text?: string;
  readonly requestId?: string;
  readonly files?: File[];
}
export interface ConversationHostState {
  readonly threadId: string;
  readonly requestId: string;
  readonly runId: string | null;
  readonly content: string;
  readonly streaming: boolean;
  readonly error: string | null;
}
export interface ConversationHost {
  readContext(threadId: string): Promise<string | null>;
  subscribe(threadId: string, listener: (command: ConversationHostCommand) => void): () => void;
  onState(state: ConversationHostState): void;
}

export interface WorkbenchHostOptions {
  readonly conversation?: ConversationHost;
  readonly branding?: {
    readonly appName: string;
    readonly markUrl?: string;
  };
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly getPortalContainer?: () => HTMLElement;
  readonly onToggleSidebar?: () => void;
  readonly getRegionContainer?: (region: "sidebar" | "panel") => HTMLElement | null;
  readonly onPanelStateChange?: (
    state: { open: boolean; maximized: boolean },
    setOpen: (open: boolean) => void,
  ) => void;
  readonly readBearerToken: () => Promise<string>;
  readonly initialPath?: string;
  readonly layout?: "workbench" | "conversation" | "compact";
}
export interface NativeWorkbench {
  createSurface(
    path: string,
    layout?: WorkbenchHostOptions["layout"],
  ): Promise<{ readonly Component: ComponentType }>;
}
export function createNativeWorkbench(options: WorkbenchHostOptions): Promise<NativeWorkbench>;
