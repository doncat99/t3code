import { memo, useMemo, type ComponentType, type ComponentProps, type ReactElement } from "react";
import { createMarkdownRenderer } from "../../../apps/web/src/components/chat/markdownRenderer";
import { splitMarkdownBlocks } from "../../../apps/web/src/components/chat/markdownStreamBlocks";
import type { MarkdownExtensions } from "../../../apps/web/src/markdown/wordsHast";

export type NativeMarkdownComponents = {
  [Tag in keyof React.JSX.IntrinsicElements]?: ComponentType<
    ComponentProps<Tag> & { node?: unknown }
  >;
};

export interface NativeChatMarkdownProps {
  text: string;
  isStreaming?: boolean;
  userMessage?: boolean;
  className?: string;
  /** Host renderers retain business actions, media authorization and artifact ownership. */
  components?: NativeMarkdownComponents;
  /** Host maps authorized workspace/media URLs. Unsafe protocols remain rejected. */
  resolveUrl?: (url: string, attribute: string) => string;
}
const EMPTY_COMPONENTS = {};
const ASSISTANT_EXTENSIONS: MarkdownExtensions = {};
const USER_EXTENSIONS: MarkdownExtensions = { userMessage: true, leadingWhitespace: true };
function safeUrl(url: string): string {
  return /^(?:javascript|vbscript|file|data):/i.test(url.trim()) ? "" : url;
}
/** T3 ChatMarkdown's exact Words -> sanitized HAST -> React renderer and streaming block splitter.
 * App state and execution actions are deliberately supplied by the embedding host. */
export const NativeChatMarkdown = memo(function NativeChatMarkdown({
  text,
  isStreaming = false,
  userMessage = false,
  className,
  components = EMPTY_COMPONENTS,
  resolveUrl,
}: NativeChatMarkdownProps) {
  const renderer = useMemo(
    () =>
      createMarkdownRenderer({
        markdown: {
          math: true,
          breaks: false,
          escapeHtml: false,
          insights: true,
          extensions: userMessage ? USER_EXTENSIONS : ASSISTANT_EXTENSIONS,
        },
        components,
        urlTransform: (url, key) =>
          safeUrl(resolveUrl ? resolveUrl(safeUrl(url), key) : safeUrl(url)),
      }),
    [components, resolveUrl, userMessage],
  );
  const blocks = isStreaming ? (splitMarkdownBlocks(text) ?? [text]) : [text];
  return (
    <div
      className={[
        "chat-markdown",
        "t3-native-markdown",
        userMessage ? "user-message-markdown" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      data-streaming={isStreaming ? "" : undefined}
    >
      {blocks.map((source, index) => {
        const entry = renderer.parse(source);
        if (!isStreaming || index < blocks.length - 1) renderer.remember(source, entry);
        // Streaming blocks are append-only; position keeps the active block mounted.
        // oxlint-disable-next-line react/no-array-index-key
        return <MarkdownBlock key={index} element={renderer.element(entry)} />;
      })}
    </div>
  );
});
function MarkdownBlock({ element }: { element: ReactElement }) {
  return element;
}
