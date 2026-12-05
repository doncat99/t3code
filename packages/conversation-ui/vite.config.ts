import tailwindcss from "../../apps/web/node_modules/@tailwindcss/vite/dist/index.mjs";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
const path = (value: string) => NodeURL.fileURLToPath(new URL(value, import.meta.url));
export default {
  base: "./",
  plugins: [
    {
      name: "conversation-react-peers",
      enforce: "pre",
      transform(code, id) {
        if (!/\.[cm]?js$/.test(id)) return;
        const peers = new Map<string, string>();
        const transformed = code.replace(
          /\brequire\(["'](react(?:-dom)?(?:\/[^"']+)?)["']\)/g,
          (_match, peer) => {
            if (!peers.has(peer)) peers.set(peer, `__conversationPeer${peers.size}`);
            return peers.get(peer)!;
          },
        );
        if (!peers.size) return;
        return {
          code:
            [...peers].map(([peer, name]) => `import * as ${name} from "${peer}";`).join("\n") +
            "\n" +
            transformed,
          map: null,
        };
      },
    },
    tailwindcss(),
    {
      name: "conversation-public-types",
      generateBundle(_options, bundle) {
        // Preserve statically analyzable worker URLs for downstream bundlers.
        for (const output of Object.values(bundle)) {
          if (output.type !== "chunk") continue;
          output.code = output.code.replace(
            /new URL\(\s*\/\* @vite-ignore \*\/\s*new URL\("(assets\/[^"\n]+)", import\.meta\.url\)\.href,\s*"" \+ import\.meta\.url\s*\)/g,
            (_match, asset) => `new URL("./${asset}", import.meta.url)`,
          );
        }
        this.emitFile({
          type: "asset",
          fileName: "index.d.ts",
          source: NodeFS.readFileSync(path("./src/public.d.ts"), "utf8"),
        });
      },
    },
  ],
  define: { "import.meta.env.T3_CONVERSATION_EMBEDDED": "true" },
  resolve: {
    conditions: ["module", "production"],
    alias: {
      "gt-react": path("../../apps/web/node_modules/gt-react/dist/index.client.mjs"),
      "~": path("../../apps/web/src"),
      "@pierre/words/core": path("../../apps/web/node_modules/@pierre/words/dist/core.js"),
      "@pierre/words/wasm": path("../../apps/web/node_modules/@pierre/words/dist/words.wasm.mjs"),
      tailwindcss: path("../../apps/web/node_modules/tailwindcss"),
    },
  },
  build: {
    outDir: path("./dist"),
    rollupOptions: { external: [/^react(?:\/|$)/, /^react-dom(?:\/|$)/] },
    lib: {
      entry: path("./src/index.tsx"),
      formats: ["es"],
      fileName: "index",
      cssFileName: "style",
    },
  },
};
