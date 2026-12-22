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
  submitTurn?(event: {
    threadId: string;
    text: string;
    files?: File[];
    attachmentCount: number;
    modelSelection: {
      instanceId: string;
      model: string;
      options: ReadonlyArray<{ id: string; value: string | boolean }>;
    };
  }): Promise<boolean>;
  readContext(
    threadId: string,
    prompt?: string,
    scope?: { projectId: string; draft: boolean },
  ): Promise<string | null>;
  subscribe(threadId: string, listener: (command: ConversationHostCommand) => void): () => void;
  onState(state: ConversationHostState): void;
  readMessageFeedback?(event: {
    threadId: string;
    messageId: string;
    itemId: string;
  }): Promise<"up" | "down" | null>;
  onMessageAction?(event: {
    threadId: string;
    messageId: string;
    itemId: string;
    action: "rate-up" | "rate-down" | "clear";
  }): void | Promise<void>;
  onAssistantMessage?(message: {
    readonly threadId: string;
    readonly messageId: string;
    readonly updatedAt: string;
    readonly text: string;
  }): void;
}

export interface ComposerHostState {
  readonly threadId: string;
  readonly prompt: string;
  readonly modelSelection: { readonly instanceId: string; readonly model: string };
  readonly contextWindow: { readonly usedTokens: number; readonly maxTokens: number | null } | null;
}

export interface WorkbenchHostOptions {
  /** Read and update the independent Codex credential source in provider settings. */
  readonly isOntoScienceProviderForCodexEnabled?: () => boolean;
  readonly setOntoScienceProviderForCodexEnabled?: (enabled: boolean) => Promise<void>;
  /** Read and update the independent Claude credential source in provider settings. */
  readonly isOntoScienceProviderForClaudeEnabled?: () => boolean;
  readonly setOntoScienceProviderForClaudeEnabled?: (enabled: boolean) => Promise<void>;
  readonly onComposerToolsChange?: (container: HTMLElement, state: ComposerHostState) => void;
  readonly onComposerToolsUnmount?: (container: HTMLElement) => void;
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
  readonly onPathChange?: (path: string) => void;
  readonly layout?: "workbench" | "conversation" | "compact";
}

let host: WorkbenchHostOptions | undefined;

export function configureWorkbenchHost(options: WorkbenchHostOptions): void {
  if (host) throw new Error("The native workbench is already configured for this page.");
  const http = new URL(options.httpBaseUrl);
  const ws = new URL(options.wsBaseUrl);
  if (!/^https?:$/.test(http.protocol) || !/^wss?:$/.test(ws.protocol)) {
    throw new Error("Invalid native workbench transport protocols.");
  }
  if (http.host !== ws.host || (http.protocol === "https:" && ws.protocol !== "wss:")) {
    throw new Error("Native workbench transports must identify the same environment.");
  }
  if (
    options.initialPath &&
    (!options.initialPath.startsWith("/") || options.initialPath.startsWith("//"))
  ) {
    throw new Error("Native workbench initialPath must be an internal route.");
  }
  if (options.branding && options.branding.appName.trim() === "") {
    throw new Error("Native workbench branding requires a non-empty appName.");
  }
  if (options.branding?.markUrl && !options.branding.markUrl.startsWith("/")) {
    throw new Error("Native workbench branding markUrl must be an app-local path.");
  }
  host = Object.freeze({ ...options, httpBaseUrl: http.href, wsBaseUrl: ws.href });
  setWorkbenchLayout(options.layout ?? "workbench");
}

export function readWorkbenchHost(): WorkbenchHostOptions | undefined {
  return host;
}

export function workbenchPortalContainer(): HTMLElement {
  return host?.getPortalContainer?.() ?? document.body;
}

let layout = "workbench" as NonNullable<WorkbenchHostOptions["layout"]>;
const layoutListeners = new Set<() => void>();
export function setWorkbenchLayout(next: typeof layout): void {
  if (layout === next) return;
  layout = next;
  for (const listener of layoutListeners) listener();
}
export function readWorkbenchLayout() {
  return layout;
}
export function subscribeWorkbenchLayout(listener: () => void) {
  layoutListeners.add(listener);
  return () => {
    layoutListeners.delete(listener);
  };
}
