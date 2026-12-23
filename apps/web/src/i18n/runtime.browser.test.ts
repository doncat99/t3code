import { describe, expect, it, vi } from "vite-plus/test";
import { createElement } from "react";
import { T, useGT } from "gt-react";
import { render } from "../../test/render";

import { getI18nSnapshot, startI18n } from "./runtime";
import { NativeConversationProvider } from "../../../../packages/conversation-ui/src/NativeConversationProvider";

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
      expect(getI18nSnapshot()).toMatchObject({
        locale: "zh",
        formattingLocale: "zh-CN",
      }),
    );

    using languageWrites = vi.spyOn(document.documentElement, "lang", "set");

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
      createElement(NativeConversationProvider, null, createElement(Copy)),
      { locale: false, router: false },
    );
    await vi.waitFor(() => expect(screen.container.textContent).toBe("通知恢复设备默认设置"));

    expect(languageWrites).not.toHaveBeenCalled();
    document.documentElement.lang = "en";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toMatchObject({
        locale: "en",
        formattingLocale: "en",
      }),
    );

    await vi.waitFor(() =>
      expect(screen.container.textContent).toBe("NotificationsRestore device defaults"),
    );
    document.documentElement.lang = "zh";
    await vi.waitFor(() => expect(screen.container.textContent).toBe("通知恢复设备默认设置"));

    await screen.unmount();
    document.documentElement.lang = "fa-IR";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toMatchObject({
        locale: "en",
        formattingLocale: "fa-IR",
      }),
    );
  });
});
