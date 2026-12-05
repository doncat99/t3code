import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { render } from "../../test/render";
import { ConversationLayoutContext } from "../conversationLayout";
import { ThreadRouteView } from "./ThreadRouteView";

vi.mock("./ChatView", () => ({ default: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => new Set() }));
vi.mock("../composerDraftStore", () => ({
  useComposerDraftStore: (select: (store: object) => unknown) =>
    select({
      getDraftSession: () => null,
      getPromotedDraftRedirect: () => null,
      getDraftThreadByRef: () => null,
      getDraftIdByRef: () => null,
      hasDraftThreadsInEnvironment: () => false,
    }),
}));
vi.mock("../sidebarPendingFileDropStore", () => ({
  useSidebarPendingFileDropStore: {
    getState: () => ({ clearPendingFileDropsForThread: () => {} }),
  },
}));
vi.mock("../state/entities", () => ({
  useEnvironmentThreadRefs: () => ["other"],
  useAnyEnvironmentHiding: () => false,
  useQuietThreadShell: () => ({ deletedAt: "2026-01-01" }),
}));
vi.mock("../state/presentation", () => ({ environmentUnreachableAtom: () => null }));
vi.mock("../rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../state/shell", () => ({ useEnvironmentShellStatus: () => "ready" }));
vi.mock("../state/threads", () => ({
  environmentThreadShells: { hiddenThreadKeysAtom: null },
  threadFamilies: { mount: () => () => {} },
  useEnvironmentThread: () => ({ data: { _tag: "None" } }),
}));
vi.mock("../threadRoutes", () => ({
  isThreadRouteSnapshotAuthoritative: () => true,
  resolveThreadRouteRenderState: () => "missing",
  buildThreadRouteParams: (ref: unknown) => ref,
}));
vi.mock("./ui/sidebar", () => ({
  SidebarInset: (props: React.ComponentProps<"div">) => <div {...props} />,
}));

const target = {
  kind: "server" as const,
  threadRef: {
    environmentId: EnvironmentId.make("env"),
    threadId: ThreadId.make("deleted"),
  },
};

describe("hosted native thread navigation", () => {
  it("keeps a deleted compact thread inside its pane", async () => {
    await using screen = await render(
      <ConversationLayoutContext value="compact">
        <ThreadRouteView target={target} />
      </ConversationLayoutContext>,
      { router: "/main-thread" },
    );
    await expect.element(screen.getByText("This thread is no longer available.")).toBeVisible();
    expect(screen.router!.state.location.pathname).toBe("/main-thread");
  });
  it("retains native full-workbench navigation for a deleted thread", async () => {
    await using screen = await render(<ThreadRouteView target={target} />, { router: "/deleted" });
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/"));
  });
});
