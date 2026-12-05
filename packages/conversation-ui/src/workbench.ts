import {
  configureWorkbenchHost,
  type WorkbenchHostOptions,
} from "../../../apps/web/src/workbenchHost";
export type { WorkbenchHostOptions } from "../../../apps/web/src/workbenchHost";

/** Configure before loading native stores, which resolve their environment on first use. */
export async function createNativeWorkbench(options: WorkbenchHostOptions) {
  configureWorkbenchHost(options);
  const { createWorkbench } = await import("./workbenchRuntime");
  return createWorkbench(options);
}
