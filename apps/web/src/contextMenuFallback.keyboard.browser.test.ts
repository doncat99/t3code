import { expect, it } from "vite-plus/test";
import { configureWorkbenchHost } from "./workbenchHost";
import {
  dismissContextMenu,
  isContextMenuOpen,
  showContextMenuFallback,
} from "./contextMenuFallback";

const items = [
  { id: "heading", label: "Thread actions", header: true },
  { id: "disabled", label: "Unavailable", disabled: true },
  { id: "rename", label: "Rename" },
  { id: "pin", label: "Pinned", checked: true, separatorBefore: true },
  {
    id: "copy",
    label: "Copy",
    children: [
      { id: "copy-unavailable", label: "Unavailable copy", disabled: true },
      { id: "path", label: "Path" },
      { id: "branch", label: "Branch" },
    ],
  },
];

function setup() {
  const origin = document.createElement("button");
  origin.textContent = "Selected thread";
  document.body.append(origin);
  origin.focus();
  return {
    origin,
    [Symbol.dispose]() {
      dismissContextMenu();
      origin.remove();
    },
  };
}

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(event);
  return event;
}

const label = () => document.activeElement?.textContent;

const portal = document.createElement("div");
portal.className = "t3-native-workbench";
document.body.append(portal);
configureWorkbenchHost({
  httpBaseUrl: "http://localhost",
  wsBaseUrl: "ws://localhost",
  readBearerToken: async () => "",
  getPortalContainer: () => portal,
});

it("mounts the menu and submenu inside the workbench theme scope", async () => {
  using _fixture = setup();
  const result = showContextMenuFallback(items);
  expect(document.querySelector("[data-context-menu]")?.parentElement).toBe(portal);
  press("End");
  press("ArrowRight");
  expect(document.querySelectorAll("[data-context-menu]")).toHaveLength(2);
  expect(
    [...document.querySelectorAll("[data-context-menu]")].every(
      (menu) => menu.parentElement === portal,
    ),
  ).toBe(true);
  dismissContextMenu();
  await expect(result).resolves.toBeNull();
});

it("opens and cancels one submenu level at a time, then returns to the thread", async () => {
  using fixture = setup();
  const result = showContextMenuFallback(items);
  press("End");
  const parent = document.activeElement;
  press("ArrowRight");
  expect(label()).toBe("Path");
  press("ArrowLeft");
  expect(document.activeElement).toBe(parent);
  press("Enter");
  expect(label()).toBe("Path");
  press("Escape");
  expect(document.activeElement).toBe(parent);
  expect(isContextMenuOpen()).toBe(true);
  press("Escape");
  expect(document.activeElement).toBe(fixture.origin);
  await expect(result).resolves.toBeNull();
});

it("activates the focused action with Space or Enter", async () => {
  using _fixture = setup();
  const first = showContextMenuFallback(items);
  press(" ");
  await expect(first).resolves.toBe("rename");
  const second = showContextMenuFallback(items);
  press("Enter");
  await expect(second).resolves.toBe("rename");
});
