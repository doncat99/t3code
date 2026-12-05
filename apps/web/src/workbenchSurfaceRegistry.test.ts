import { describe, expect, it } from "vite-plus/test";
import {
  attachWorkbenchSurface,
  snapshot,
  subscribe,
  type WorkbenchSurface,
} from "./workbenchSurfaceRegistry";

const surface = (layout: WorkbenchSurface["layout"], path: string): WorkbenchSurface => ({
  container: {} as HTMLElement,
  layout,
  path,
});
describe("native host surface lifetime", () => {
  it("keeps concurrent conversation identities when another pane detaches", () => {
    const a = surface("conversation", "/environment/a");
    const b = surface("compact", "/environment/b");
    const releaseA = attachWorkbenchSurface(a);
    const releaseB = attachWorkbenchSurface(b);
    try {
      expect(snapshot()).toEqual([a, b]);
      releaseA();
      expect(snapshot()).toEqual([b]);
      releaseA();
      expect(snapshot()).toEqual([b]);
    } finally {
      releaseA();
      releaseB();
    }
    expect(snapshot()).toEqual([]);
  });
  it("refuses two full workbench owners without removing existing conversations", () => {
    const full = surface("workbench", "/");
    const chat = surface("compact", "/environment/side");
    const release = attachWorkbenchSurface(full);
    const releaseChat = attachWorkbenchSurface(chat);
    try {
      expect(() => attachWorkbenchSurface(surface("workbench", "/"))).toThrow("already mounted");
      expect(snapshot()).toEqual([full, chat]);
    } finally {
      releaseChat();
      release();
    }
  });
  it("notifies React of mount and cleanup, then detaches the subscriber", () => {
    let changes = 0;
    const unsubscribe = subscribe(() => changes++);
    const release = attachWorkbenchSurface(surface("compact", "/environment/a"));
    expect(changes).toBe(1);
    unsubscribe();
    release();
    expect(changes).toBe(1);
  });
});
