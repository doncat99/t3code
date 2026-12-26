import { useRef, type ReactNode } from "react";
import type { LegendListRef } from "@legendapp/list/react";
import { ConversationTimeline } from "../../../apps/web/src/components/chat/MessagesTimeline";
import type { TimelineEntry } from "../../../apps/web/src/session-logic";
import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { useTimelineFollow } from "../../../apps/web/src/components/chat/useTimelineFollow";
import { ScrollToEndButton } from "../../../apps/web/src/components/chat/TimelineOverlays";
import { NativeConversationProvider } from "./NativeConversationProvider";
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
const EMPTY: never[] = [];
function unsupportedThreadAction(): never {
  throw new Error("The host has not enabled this thread action");
}
export function NativeMessagesTimeline({
  entries,
  threadKey,
  environmentId,
  isWorking,
  renderMessage,
  onIsAtEndChange,
  onOpenThread,
  onOpenPullRequest,
  theme = "light",
  className,
  footer,
}: NativeMessagesTimelineProps) {
  const listRef = useRef<LegendListRef | null>(null);
  const timelineEntries: readonly TimelineEntry[] = entries.map((entry) => ({
    ...entry,
    kind: "message" as const,
    message: {
      ...entry.message,
      id: MessageId.make(entry.message.id),
      runId: entry.message.runId === null ? null : RunId.make(entry.message.runId),
    },
  }));
  const follow = useTimelineFollow({
    legendListRef: listRef,
    composerTimelineInset: 0,
    routeThreadKey: threadKey,
    activeThreadKey: threadKey,
    isServerThread: false,
    detailLoaded: true,
    conversationRows: EMPTY,
    workRows: EMPTY,
    threadStatus: "live",
    activeActivityRun: null,
    activeRunningTurnId: null,
    timelineEntries,
    timelineAnchorMessageId: null,
    setTimelineAnchor: () => {},
  });
  return (
    <NativeConversationProvider>
      <div
        className={className}
        data-t3-native-timeline="true"
        style={{ height: "100%", minHeight: 0, position: "relative" }}
      >
        <ConversationTimeline
          listRef={listRef}
          timelineEntries={timelineEntries}
          routeThreadKey={threadKey}
          activeThreadEnvironmentId={EnvironmentId.make(environmentId)}
          isWorking={isWorking}
          latestRun={null}
          turnDiffSummaries={EMPTY}
          runs={EMPTY}
          supportsConversationRollback={false}
          isRevertingCheckpoint={false}
          onRevertToTurnCount={unsupportedThreadAction}
          onImageExpand={unsupportedThreadAction}
          onOpenThread={onOpenThread ?? unsupportedThreadAction}
          openPullRequest={(event, url) => {
            event.preventDefault();
            if (!onOpenPullRequest) unsupportedThreadAction();
            onOpenPullRequest(url);
            return true;
          }}
          markdownCwd={undefined}
          workspaceRoot={undefined}
          resolvedTheme={theme}
          timestampFormat="locale"
          anchorMessageId={null}
          onAnchorReady={() => {}}
          onAnchorSizeChanged={() => {}}
          contentInsetEndAdjustment={0}
          onIsAtEndChange={(atEnd) => {
            follow.onIsAtEndChangeStable(atEnd);
            onIsAtEndChange?.(atEnd);
          }}
          onViewportAttach={follow.attachTimelineViewport}
          onFooterGrow={follow.onTimelineFooterGrowStable}
          liveFollowEnabled={follow.timelineLiveFollowEnabled}
          emptyPlaceholderInset={0}
          renderMessage={renderMessage}
          footer={footer}
        />
        {follow.showScrollToBottom ? (
          <ScrollToEndButton
            summary={null}
            bottom={4}
            onScrollToEnd={() => follow.scrollToEnd(true)}
          />
        ) : null}
      </div>
    </NativeConversationProvider>
  );
}
