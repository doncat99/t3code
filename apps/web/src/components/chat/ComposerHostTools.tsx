import { useLayoutEffect, useRef } from "react";
import { readWorkbenchHost, type ComposerHostState } from "../../workbenchHost";

export function ComposerHostTools({ state }: { state: ComposerHostState }) {
  const container = useRef<HTMLDivElement>(null);
  const host = readWorkbenchHost();
  const {
    threadId,
    prompt,
    modelSelection: { instanceId, model },
    contextWindow,
  } = state;
  const usedTokens = contextWindow?.usedTokens;
  const maxTokens = contextWindow?.maxTokens;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Register the native composer DOM slot and its current inputs with the embedding host.
  useLayoutEffect(() => {
    const node = container.current;
    if (node)
      host?.onComposerToolsChange?.(node, {
        threadId,
        prompt,
        modelSelection: { instanceId, model },
        contextWindow:
          usedTokens === undefined ? null : { usedTokens, maxTokens: maxTokens ?? null },
      });
  }, [host, threadId, prompt, instanceId, model, usedTokens, maxTokens]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the host portal registry entry when its native DOM slot unmounts.
  useLayoutEffect(() => {
    const node = container.current;
    return () => {
      if (node) host?.onComposerToolsUnmount?.(node);
    };
  }, [host]);
  return host?.onComposerToolsChange ? (
    <div
      ref={container}
      data-chat-composer-host-tools="true"
      className="flex min-w-0 shrink-0 items-center"
    />
  ) : null;
}
