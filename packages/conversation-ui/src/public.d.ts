import type { CSSProperties, ReactNode, ComponentProps, ComponentType, JSX } from "react";
export type ConversationDensity = "full" | "compact";
export type ConversationMessageRole = "user" | "assistant" | "system" | "tool";
export interface ConversationMessageProps {
  role: ConversationMessageRole;
  density?: ConversationDensity;
  label?: string;
  status?: "streaming" | "complete" | "error";
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}
export declare function ConversationMessage(
  props: ConversationMessageProps,
): import("react/jsx-runtime").JSX.Element;
export interface ConversationSurfaceProps extends React.HTMLAttributes<HTMLElement> {
  density?: ConversationDensity;
  children: ReactNode;
  className?: string;
}
export declare function ConversationSurface(
  props: ConversationSurfaceProps,
): import("react/jsx-runtime").JSX.Element;
export interface ConversationComposerProps {
  density?: ConversationDensity;
  children: ReactNode;
  className?: string;
}
export declare function ConversationComposer(
  props: ConversationComposerProps,
): import("react/jsx-runtime").JSX.Element;

export type NativeMarkdownComponents = {
  [Tag in keyof JSX.IntrinsicElements]?: ComponentType<ComponentProps<Tag> & { node?: unknown }>;
};
export interface NativeChatMarkdownProps {
  text: string;
  isStreaming?: boolean;
  userMessage?: boolean;
  className?: string;
  components?: NativeMarkdownComponents;
  resolveUrl?: (url: string, attribute: string) => string;
}
export declare const NativeChatMarkdown: React.MemoExoticComponent<
  (props: NativeChatMarkdownProps) => JSX.Element
>;
export declare const ComposerSurface: {
  Shell: (props: ComponentProps<"div"> & { contextRow?: boolean }) => JSX.Element;
  Host: (props: ComponentProps<"div">) => JSX.Element;
  Main: (props: ComponentProps<"div">) => JSX.Element;
  ContextStrip: (props: ComponentProps<"div">) => JSX.Element;
};

export interface ComposerPromptEditorHandle {
  focus(): void;
  focusAt(cursor: number): void;
  focusAtEnd(): void;
  pasteAtCodeBlockEnd(clipboardData: DataTransfer): boolean;
  readSelectionRange(): { start: number; end: number };
  readSnapshot(): { value: string; cursor: number; expandedCursor: number; contextIds: string[] };
  isCaretOnVisualEdge(edge: "start" | "end"): boolean;
}
export interface NativeComposerPromptEditorProps {
  testId?: string;
  value: string;
  onChange: (value: string, cursor: number) => void;
  onSelectionChange?: (value: string, cursor: number) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onPaste?: (event: React.ClipboardEvent<HTMLElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  containerClassName?: string;
  ariaLabel?: string;
  draftKey?: string;
  suggestionListId?: string;
  activeSuggestionId?: string;
  editorRef?: React.RefObject<ComposerPromptEditorHandle | null>;
}
export declare function NativeComposerPromptEditor(
  props: NativeComposerPromptEditorProps,
): JSX.Element;
export declare function NativeConversationProvider(props: { children: ReactNode }): JSX.Element;
export interface NativeTimelineMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  runId: string | null;
  streaming: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface NativeTimelineEntry {
  id: string;
  createdAt: string;
  message: NativeTimelineMessage;
}
export interface NativeMessagesTimelineProps {
  entries: readonly NativeTimelineEntry[];
  threadKey: string;
  environmentId: string;
  isWorking: boolean;
  renderMessage: (message: NativeTimelineMessage) => ReactNode;
  onIsAtEndChange?: (atEnd: boolean) => void;
  onOpenThread?: (threadId: string, environmentId?: string) => void;
  onOpenPullRequest?: (url: string) => void;
  theme?: "light" | "dark";
  className?: string;
  footer?: ReactNode;
}
export declare function NativeMessagesTimeline(props: NativeMessagesTimelineProps): JSX.Element;
