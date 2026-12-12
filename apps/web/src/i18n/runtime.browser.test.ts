import { describe, expect, it, vi } from "vite-plus/test";
import { createElement } from "react";
import { T, useGT } from "gt-react";
import { render } from "../../test/render";
import { I18nProvider } from "./I18nProvider";

vi.mock("../hooks/useSettings", () => ({
  getClientSettings: vi.fn(() => ({ language: "en-US" })),
  subscribeClientSettings: vi.fn(() => () => undefined),
}));

import { getI18nSnapshot, startI18n } from "./runtime";

describe("embedded i18n runtime", () => {
  const originalLanguage = document.documentElement.lang;

  it("reads the host language at startup and follows later host changes", async () => {
    using fixture = new DisposableStack();
    fixture.defer(() => vi.unstubAllEnvs());
    fixture.defer(() => {
      document.documentElement.lang = originalLanguage;
    });
    vi.stubEnv("T3_CONVERSATION_EMBEDDED", "true");
    document.documentElement.lang = "zh-CN";

    startI18n();
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toEqual({
        locale: "zh",
        formattingLocale: "zh-CN",
      }),
    );

    // Importing conversation components after workbench startup must preserve its locale.
    const { NativeConversationProvider } =
      await import("../../../../packages/conversation-ui/src/NativeConversationProvider");
    function Copy() {
      const gt = useGT();
      return createElement(
        "div",
        null,
        gt`Notifications`,
        createElement(T, null, "Restore device defaults"),
      );
    }
    await using screen = await render(
      createElement(
        "div",
        null,
        createElement(I18nProvider, null, createElement(Copy)),
        createElement(NativeConversationProvider, null, createElement(Copy)),
      ),
      { locale: false, router: false },
    );
    await vi.waitFor(() =>
      expect(screen.container.textContent).toBe("通知恢复设备默认设置通知恢复设备默认设置"),
    );

    document.documentElement.lang = "en";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toEqual({
        locale: "en",
        formattingLocale: "en",
      }),
    );

    await vi.waitFor(() =>
      expect(screen.container.textContent).toBe(
        "NotificationsRestore device defaultsNotificationsRestore device defaults",
      ),
    );
    document.documentElement.lang = "zh";
    await vi.waitFor(() =>
      expect(screen.container.textContent).toBe("通知恢复设备默认设置通知恢复设备默认设置"),
    );

    await screen.unmount();
    document.documentElement.lang = "fa-IR";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toEqual({
        locale: "en",
        formattingLocale: "fa-IR",
      }),
    );
  });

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
      await import(/* @vite-ignore */ `${root}dist-workbench/workbench.js`);
      await import(
        /* @vite-ignore */ `${root}dist-workbench/${import.meta.env.T3_TEST_WORKBENCH_RUNTIME}`
      );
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
      runtime.startI18n();
      await runtime.whenLocaleReady();
      await using screen = await render(
        createElement(
          "div",
          null,
          createElement(BuiltProvider, null, createElement(Copy)),
          createElement(native.NativeConversationProvider, null, createElement(Copy)),
        ),
        { locale: false, router: false },
      );
      await vi.waitFor(() =>
        expect(screen.container.textContent).toBe("通知恢复设备默认设置通知恢复设备默认设置"),
      );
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
