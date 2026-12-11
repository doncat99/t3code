import { describe, expect, it, vi } from "vite-plus/test";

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

    document.documentElement.lang = "en-US";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toEqual({
        locale: "en",
        formattingLocale: "en-US",
      }),
    );

    document.documentElement.lang = "fa-IR";
    await vi.waitFor(() =>
      expect(getI18nSnapshot()).toEqual({
        locale: "en",
        formattingLocale: "fa-IR",
      }),
    );
  });
});
