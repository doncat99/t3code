import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import "./style.css";
import {
  ComposerSurface,
  composerMainSurfaceClassName,
} from "../../../apps/web/src/components/chat/ComposerSurface";
export { ComposerSurface };
export { NativeChatMarkdown } from "./NativeChatMarkdown";
export type { NativeChatMarkdownProps, NativeMarkdownComponents } from "./NativeChatMarkdown";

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

/** T3's reusable message row; content and business actions stay owned by the host. */
export function ConversationMessage({
  role,
  density = "full",
  label,
  status = "complete",
  children,
  className,
  style,
}: ConversationMessageProps) {
  return (
    <article
      className={[
        "t3-conversation-message",
        "t3-conversation-message--" + role,
        "t3-conversation-message--" + density,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-t3-message-role={role}
      data-t3-message-status={status}
      aria-live={status === "streaming" ? "polite" : undefined}
      style={style}
    >
      {label ? <div className="t3-conversation-message__label">{label}</div> : null}
      <div className="t3-conversation-message__content">{children}</div>
    </article>
  );
}

export interface ConversationSurfaceProps extends HTMLAttributes<HTMLElement> {
  density?: ConversationDensity;
  children: ReactNode;
  className?: string;
}

/** Shared full/side-chat layout boundary; the host owns scrolling and business controls. */
export function ConversationSurface({
  density = "full",
  children,
  className,
  ...props
}: ConversationSurfaceProps) {
  return (
    <section
      {...props}
      className={["t3-conversation-surface", "t3-conversation-surface--" + density, className]
        .filter(Boolean)
        .join(" ")}
      data-t3-conversation-density={density}
    >
      {children}
    </section>
  );
}

export interface ConversationComposerProps {
  density?: ConversationDensity;
  children: ReactNode;
  className?: string;
}

/** T3 composer frame for embedding host-owned composer controls. */
export function ConversationComposer({
  density = "full",
  children,
  className,
}: ConversationComposerProps) {
  return (
    <ComposerSurface.Shell
      className={["t3-conversation-composer", "t3-conversation-composer--" + density, className]
        .filter(Boolean)
        .join(" ")}
      data-t3-conversation-composer="true"
    >
      <ComposerSurface.Host>
        <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
          {children}
        </div>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
export { ComposerPromptEditorTiptap } from "../../../apps/web/src/components/ComposerPromptEditorTiptap";
export { MessagesTimeline } from "../../../apps/web/src/components/chat/MessagesTimeline";
export { AppAtomRegistryProvider } from "../../../apps/web/src/rpc/atomRegistry";
export { NativeComposerPromptEditor } from "./NativeComposerPromptEditor";
export { NativeConversationProvider } from "./NativeConversationProvider";

export { NativeMessagesTimeline } from "./NativeMessagesTimeline";
export type {
  NativeTimelineMessage,
  NativeTimelineEntry,
  NativeMessagesTimelineProps,
} from "./NativeMessagesTimeline";
export type { NativeComposerPromptEditorProps } from "./NativeComposerPromptEditor";
export type { ComposerPromptEditorHandle } from "../../../apps/web/src/components/ComposerPromptEditorTiptap";
