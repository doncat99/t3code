/** Only explicitly trusted local hosts may frame this privileged workbench. */
export function hostFrameHeaders(origins?: string): Record<string, string> {
  if (origins === undefined)
    return {
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
    };
  const values = origins.split(" ");
  for (const origin of values) {
    const url = new URL(origin);
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.origin !== origin ||
      url.username ||
      url.password
    ) {
      throw new Error("T3CODE_HOST_FRAME_ORIGIN must contain exact loopback HTTP origins");
    }
  }
  return { "Content-Security-Policy": `frame-ancestors ${values.join(" ")}` };
}
