import { describe, expect, it, vi } from "vite-plus/test";
import { fetchHostedCredential } from "./hostToken.ts";

const broker = { endpoint: "http://127.0.0.1:1234/api/t3/default-token", token: "a".repeat(64) };
describe("host credential helper", () => {
  it("prints only a renewable runtime token and refuses redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ token: "b".repeat(64) }));
    expect(await fetchHostedCredential(broker, fetchImpl)).toBe("b".repeat(64));
    expect(fetchImpl).toHaveBeenCalledWith(
      broker.endpoint,
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        headers: { Authorization: `Bearer ${broker.token}` },
      }),
    );
  });
  it.each([
    () => new Response("denied", { status: 401 }),
    () => Response.json({ token: "upstream-account-secret" }),
    () => new Response("x".repeat(4097)),
  ])("rejects unusable credentials", async (response) => {
    await expect(fetchHostedCredential(broker, async () => response())).rejects.toThrow();
  });
});
