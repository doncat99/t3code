export type EmbeddedAppearance = "light" | "dark";

const WORKBENCH_ROOT_SELECTOR = ".t3-native-workbench";
const DARK_MODE_QUERY = "(prefers-color-scheme: dark)";

export function resolveEmbeddedAppearance(
  root: HTMLElement,
  systemDark: boolean,
): EmbeddedAppearance {
  if (root.dataset.theme === "light" || root.dataset.theme === "dark") {
    return root.dataset.theme;
  }
  return systemDark ? "dark" : "light";
}

function syncWorkbenchRoots(appearance: EmbeddedAppearance): void {
  document.querySelectorAll<HTMLElement>(WORKBENCH_ROOT_SELECTOR).forEach((element) => {
    element.classList.toggle("dark", appearance === "dark");
  });
}

export function syncEmbeddedAppearance(): EmbeddedAppearance {
  const media = window.matchMedia?.(DARK_MODE_QUERY);
  const appearance = resolveEmbeddedAppearance(document.documentElement, media?.matches ?? false);
  syncWorkbenchRoots(appearance);
  return appearance;
}

function syncAddedWorkbenchRoots(nodes: NodeList, appearance: EmbeddedAppearance): void {
  for (const node of nodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(WORKBENCH_ROOT_SELECTOR)) {
      node.classList.toggle("dark", appearance === "dark");
    }
    node.querySelectorAll<HTMLElement>(WORKBENCH_ROOT_SELECTOR).forEach((element) => {
      element.classList.toggle("dark", appearance === "dark");
    });
  }
}

export function observeEmbeddedAppearance(
  onChange: (appearance: EmbeddedAppearance) => void,
): () => void {
  const root = document.documentElement;
  const media = window.matchMedia?.(DARK_MODE_QUERY);
  let appearance = syncEmbeddedAppearance();
  const sync = () => {
    appearance = syncEmbeddedAppearance();
    onChange(appearance);
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target === root) {
        sync();
      } else {
        syncAddedWorkbenchRoots(record.addedNodes, appearance);
      }
    }
  });
  observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  observer.observe(document.body, { childList: true, subtree: true });
  media?.addEventListener("change", sync);
  sync();

  return () => {
    observer.disconnect();
    media?.removeEventListener("change", sync);
  };
}
