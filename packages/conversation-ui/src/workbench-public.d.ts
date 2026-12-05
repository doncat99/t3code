import type { ComponentType } from "react";
export interface ConversationHostCommand {
  readonly type: "draft" | "send" | "stop";
  readonly threadId: string;
  readonly text?: string;
  readonly requestId?: string;
}
export interface ConversationHostState {
  readonly threadId: string;
  readonly requestId: string;
  readonly content: string;
  readonly streaming: boolean;
  readonly error: string | null;
}
export interface ConversationHost {
  readContext(threadId: string): Promise<string | null>;
  subscribe(listener: (command: ConversationHostCommand) => void): () => void;
  onState(state: ConversationHostState): void;
}

export interface WorkbenchHostOptions {
  readonly conversation?: ConversationHost;
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly getPortalContainer?: () => HTMLElement;
  readonly readBearerToken: () => Promise<string>;
  readonly initialPath?: string;
  readonly layout?: "workbench" | "conversation" | "compact";
}
export interface NativeWorkbench {
  readonly Component: ComponentType;
  navigate(path: string, layout?: WorkbenchHostOptions["layout"]): Promise<void>;
}
export function createNativeWorkbench(options: WorkbenchHostOptions): Promise<NativeWorkbench>;
