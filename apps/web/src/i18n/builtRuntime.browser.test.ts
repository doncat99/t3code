import { describe, expect, it, vi } from "vite-plus/test";
import { createElement } from "react";
import { render } from "../../test/render";

// Source and artifact runtimes own separate locale state. Keep them in isolated browser
// files so their document observers cannot drive the same GT providers concurrently.
describe("built embedded i18n runtime", () => {
  const originalLanguage = document.documentElement.lang;
  it.runIf(import.meta.env.T3_TEST_BUILT_UI)(
    "renders Chinese with both built entries loaded and follows host language changes",
    async () => {
      using fixture = new DisposableStack();
      fixture.defer(() => {
        document.documentElement.lang = originalLanguage;
      });
      document.documentElement.lang = "zh";
      const root = `/@fs${import.meta.env.T3_TEST_UI_ROOT}`;
      const native = await import(/* @vite-ignore */ `${root}dist/index.js`);
      const runtime = await import(/* @vite-ignore */ `${root}dist/i18n/runtime.js`);
      const { I18nProvider: BuiltProvider } = await import(
        /* @vite-ignore */ `${root}dist/i18n/I18nProvider.js`
      );
      const { T: BuiltT, useGT: useBuiltGT } = await import(
        /* @vite-ignore */ `${root}dist/i18n/gt.js`
      );
      function Copy() {
        const gt = useBuiltGT();
        return createElement(
          "div",
          null,
          gt`Notifications`,
          createElement(BuiltT, null, "Restore device defaults"),
        );
      }
      await using screen = await render(
        createElement(
          "div",
          null,
          createElement(native.NativeConversationProvider, null, createElement(Copy)),
          createElement(BuiltProvider, null, createElement(Copy)),
        ),
        { locale: false, router: false },
      );
      await vi.waitFor(() =>
        expect(screen.container.textContent).toBe("通知恢复设备默认设置通知恢复设备默认设置"),
      );
      await import(/* @vite-ignore */ `${root}dist-workbench/workbench.js`);
      // The private workbench runtime requires a configured transport. Its shared
      // locale owner is checked in the artifact graph and exercised by host E2E.
      await runtime.whenLocaleReady();
      document.documentElement.lang = "en";
      await vi.waitFor(() =>
        expect(screen.container.textContent).toBe(
          "NotificationsRestore device defaultsNotificationsRestore device defaults",
        ),
      );
      document.documentElement.lang = "zh";
      await vi.waitFor(() =>
        expect(screen.container.textContent).toBe("通知恢复设备默认设置通知恢复设备默认设置"),
      );
    },
  );
});
