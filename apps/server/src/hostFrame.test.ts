import { describe, expect, it } from "vite-plus/test";
import { hostFrameHeaders } from "./hostFrame.ts";

describe("host workbench frame boundary", () => {
  it("denies framing by default", () => {
    expect(hostFrameHeaders()).toEqual({
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
    });
  });
  it("allows exactly the configured local host origin", () => {
    expect(hostFrameHeaders("http://127.0.0.1:4100")).toEqual({
      "Content-Security-Policy": "frame-ancestors http://127.0.0.1:4100",
    });
  });
  it("allows explicit host aliases without allowing other ports", () => {
    expect(hostFrameHeaders("http://127.0.0.1:4100 http://localhost:4100")).toEqual({
      "Content-Security-Policy": "frame-ancestors http://127.0.0.1:4100 http://localhost:4100",
    });
  });
  it.each([
    "",
    "http://127.0.0.1:4100 https://evil.example",
    "*",
    "null",
    "https://evil.example",
    "http://127.0.0.1:4100/path",
    "http://user@127.0.0.1:4100",
    "http://127.0.0.1:4100#x",
  ])("rejects an invalid host %s", (origin) => {
    expect(() => hostFrameHeaders(origin)).toThrow();
  });
});
