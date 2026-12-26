import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { render } from "../../test/render";
import { ConversationLayoutContext } from "../conversationLayout";
import { ThreadRouteView } from "./ThreadRouteView";
import { RegistryContext } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { environmentUnreachableAtom } from "../state/presentation";
import { makeThreadFixture } from "../test-fixtures";
import { useRouterState } from "@tanstack/react-router";

const target = {
  kind: "server" as const,
  threadRef: {
    environmentId: EnvironmentId.make("env"),
    threadId: ThreadId.make("deleted"),
  },
};

function ThreadPage() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return pathname === "/main-thread" ? <ThreadRouteView target={target} /> : null;
}

describe("hosted native thread navigation", () => {
  it.each(["compact", "conversation", "workbench"] as const)(
    "handles a deleted %s thread through its own navigation",
    async (layout) => {
      const ref = target.threadRef;
      const atoms = AtomRegistry.make({
        initialValues: [
          Atom.initialValue(environmentShell.statusAtom(ref.environmentId), "live", {
            skipInitialRun: true,
          }),
          Atom.initialValue(
            environmentThreadShells.quietThreadShellAtom(ref),
            makeThreadFixture({
              environmentId: ref.environmentId,
              id: ref.threadId,
              deletedAt: "2026-01-01T00:00:00Z",
            }),
            { skipInitialRun: true },
          ),
          Atom.initialValue(
            environmentThreadShells.environmentThreadRefsAtom(ref.environmentId),
            [ref],
            { skipInitialRun: true },
          ),
          Atom.initialValue(environmentThreadShells.hiddenThreadKeysAtom, new Set(), {
            skipInitialRun: true,
          }),
          Atom.initialValue(environmentUnreachableAtom(ref.environmentId), false, {
            skipInitialRun: true,
          }),
        ],
      });
      using _fixture = { [Symbol.dispose]: () => atoms.dispose() };
      await using screen = await render(
        <RegistryContext.Provider value={atoms}>
          <ConversationLayoutContext value={layout}>
            <ThreadPage />
          </ConversationLayoutContext>
        </RegistryContext.Provider>,
        { router: "/main-thread" },
      );
      if (layout === "workbench") {
        await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/"));
      } else {
        await expect.element(screen.getByText("This thread is no longer available.")).toBeVisible();
        expect(screen.router!.state.location.pathname).toBe("/main-thread");
      }
    },
  );
});
