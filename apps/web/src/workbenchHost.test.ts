import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

beforeEach(() => vi.resetModules());

describe("embedded native workbench host", () => {
  it("uses the explicit environment and live host credential without changing browser location", async () => {
    const { configureWorkbenchHost } = await import("./workbenchHost");
    const readBearerToken = vi.fn().mockResolvedValue("scoped-credential");
    configureWorkbenchHost({
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      readBearerToken,
    });
    const { readPrimaryEnvironmentTarget } = await import("./environments/primary/target");
    const { readDesktopPrimaryBearerToken } = await import("./environments/primary/desktopAuth");
    expect(readPrimaryEnvironmentTarget()?.target).toEqual({
      httpBaseUrl: "http://127.0.0.1:13775/",
      wsBaseUrl: "ws://127.0.0.1:13775/",
    });
    expect(await readDesktopPrimaryBearerToken()).toBe("scoped-credential");
    expect(readBearerToken).toHaveBeenCalledOnce();
  });

  it("exposes the host brand before native app modules initialize", async () => {
    const { configureWorkbenchHost, readWorkbenchHost } = await import("./workbenchHost");
    configureWorkbenchHost({
      httpBaseUrl: "http://127.0.0.1:13775",
      wsBaseUrl: "ws://127.0.0.1:13775",
      branding: { appName: "OntoScience", markUrl: "/app-icon.png" },
      readBearerToken: async () => "token",
    });
    const { APP_BASE_NAME } = await import("./branding");
    expect(readWorkbenchHost()?.branding).toEqual({
      appName: "OntoScience",
      markUrl: "/app-icon.png",
    });
    expect(APP_BASE_NAME).toBe("OntoScience");
  });

  it("rejects an empty hosted app name or a non-app-local mark", async () => {
    const { configureWorkbenchHost } = await import("./workbenchHost");
    const base = {
      httpBaseUrl: "http://127.0.0.1:1",
      wsBaseUrl: "ws://127.0.0.1:1",
      readBearerToken: async () => "token",
    };
    expect(() => configureWorkbenchHost({ ...base, branding: { appName: " " } })).toThrow(
      "appName",
    );
    expect(() =>
      configureWorkbenchHost({
        ...base,
        branding: { appName: "OntoScience", markUrl: "https://example.com/mark.svg" },
      }),
    ).toThrow("app-local");
  });

  it("rejects mismatched environments and transport downgrade", async () => {
    const { configureWorkbenchHost } = await import("./workbenchHost");
    expect(() =>
      configureWorkbenchHost({
        httpBaseUrl: "https://host.example",
        wsBaseUrl: "ws://host.example",
        readBearerToken: async () => "token",
      }),
    ).toThrow();
    expect(() =>
      configureWorkbenchHost({
        httpBaseUrl: "http://127.0.0.1:1",
        wsBaseUrl: "ws://127.0.0.1:2",
        readBearerToken: async () => "token",
      }),
    ).toThrow();
  });

  it("rejects rebinding the page to another account runtime", async () => {
    const { configureWorkbenchHost } = await import("./workbenchHost");
    const options = {
      httpBaseUrl: "http://127.0.0.1:1",
      wsBaseUrl: "ws://127.0.0.1:1",
      readBearerToken: async () => "token",
    };
    configureWorkbenchHost(options);
    expect(() => configureWorkbenchHost(options)).toThrow("already configured");
  });
  it("updates the presentation without restarting native app services", async () => {
    const host = await import("./workbenchHost");
    const listener = vi.fn();
    const unsubscribe = host.subscribeWorkbenchLayout(listener);
    host.setWorkbenchLayout("compact");
    expect(host.readWorkbenchLayout()).toBe("compact");
    expect(listener).toHaveBeenCalledOnce();
    host.setWorkbenchLayout("compact");
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    host.setWorkbenchLayout("conversation");
    expect(listener).toHaveBeenCalledOnce();
  });
});
