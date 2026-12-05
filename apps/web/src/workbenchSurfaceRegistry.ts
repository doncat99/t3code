export interface WorkbenchSurface {
  readonly container: HTMLElement;
  readonly path: string;
  readonly layout: "workbench" | "conversation" | "compact";
}
const listeners = new Set<() => void>();
let surfaces: readonly WorkbenchSurface[] = [];
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function snapshot() {
  return surfaces;
}
export function attachWorkbenchSurface(surface: WorkbenchSurface) {
  if (surface.layout === "workbench" && surfaces.some((value) => value.layout === "workbench"))
    throw new Error("The native workbench is already mounted.");
  surfaces = [...surfaces, surface];
  for (const listener of listeners) listener();
  return () => {
    surfaces = surfaces.filter((value) => value !== surface);
    for (const listener of listeners) listener();
  };
}
