// oxlint-disable effecttsgo/node-builtin-import -- Vite build hooks require synchronous native filesystem access.
import { defineConfig } from "vite-plus";
import tailwindcss from "../../apps/web/node_modules/@tailwindcss/vite/dist/index.mjs";
import react from "../../apps/web/node_modules/@vitejs/plugin-react/dist/index.js";
import { parse, walk, generate } from "css-tree";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
const path = (value: string) => NodeURL.fileURLToPath(new URL(value, import.meta.url));
const i18nEntries = {
  "i18n/gt": path("../../apps/web/node_modules/gt-react/dist/index.client.mjs"),
  ...Object.fromEntries(
    ["I18nProvider.tsx", "runtime.ts", "messages.ts", "initializeI18n.ts", "locales.ts"].map(
      (file) => [`i18n/${file.replace(/\.tsx?$/, "")}`, path(`../../apps/web/src/i18n/${file}`)],
    ),
  ),
};
const sharedI18n = new Map(
  Object.entries(i18nEntries).map(([name, file]) => [
    NodeFS.realpathSync(file),
    `../dist/${name}.js`,
  ]),
);
export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "conversation-shared-i18n",
      enforce: "pre",
      async resolveId(source, importer) {
        if (!process.env.T3_WORKBENCH_BUILD) return;
        const resolved = await this.resolve(source, importer, { skipSelf: true });
        const shared =
          resolved &&
          sharedI18n.get(
            NodeFS.existsSync(resolved.id) ? NodeFS.realpathSync(resolved.id) : resolved.id,
          );
        if (shared) return { id: shared, external: true };
      },
    },
    // Native views rely on the same compiler memoization as the upstream web build.
    react({ compiler: true }),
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
          // Workers are already bundled; consumers must copy them, not compile them again.
          output.code = output.code.replace(
            /new Worker\(new URL\(("[^"\n]+"), import\.meta\.url\),/g,
            "new Worker(new URL($1, import.meta.url).href,",
          );
        }
        this.emitFile({
          type: "asset",
          fileName: process.env.T3_WORKBENCH_BUILD ? "workbench.d.ts" : "index.d.ts",
          source: NodeFS.readFileSync(
            path(
              process.env.T3_WORKBENCH_BUILD ? "./src/workbench-public.d.ts" : "./src/public.d.ts",
            ),
            "utf8",
          ),
        });
      },
    },
    {
      name: "conversation-share-workbench-assets",
      generateBundle(_options, bundle) {
        if (!process.env.T3_WORKBENCH_BUILD) return;
        const shared = new Set<string>();
        for (const [name, output] of Object.entries(bundle)) {
          if (!name.startsWith("assets/") || !name.endsWith(".js")) continue;
          const source = output.type === "chunk" ? output.code : output.source;
          const existing = path(`./dist/${name}`);
          if (!NodeFS.existsSync(existing)) continue;
          if (Buffer.from(source).equals(NodeFS.readFileSync(existing))) shared.add(name);
        }
        for (const [name, output] of Object.entries(bundle)) {
          if (shared.has(name) || !name.endsWith(".js")) continue;
          let code =
            output.type === "chunk" ? output.code : Buffer.from(output.source).toString("utf8");
          for (const asset of shared) {
            const oldPath = NodePath.posix.relative(NodePath.posix.dirname(name), asset);
            const oldUrl = oldPath.startsWith(".") ? oldPath : `./${oldPath}`;
            const newPath = NodePath.posix.relative(
              NodePath.posix.dirname(`workbench/${name}`),
              `dist/${asset}`,
            );
            code = code.replaceAll(JSON.stringify(oldUrl), JSON.stringify(newPath));
            code = code.replaceAll(`'${oldUrl}'`, `'${newPath}'`);
            code = code.replaceAll(`\`${oldUrl}\``, `\`${newPath}\``);
            if (oldPath === asset) {
              code = code.replaceAll(
                `new URL(${JSON.stringify(oldPath)}, import.meta.url)`,
                `new URL(${JSON.stringify(newPath)}, import.meta.url)`,
              );
            }
          }
          if (output.type === "chunk") output.code = code;
          else output.source = code;
        }
        for (const name of shared) delete bundle[name];
      },
    },
  ],
  css: {
    postcss: {
      plugins: [
        {
          postcssPlugin: "native-workbench-style-scope",
          OnceExit(root) {
            // The complete workbench entry is a separate build: native selectors cannot restyle its host.
            if (!process.env.T3_WORKBENCH_BUILD) return;
            // Host global element rules are unlayered. Keep native utilities in that
            // same cascade level, with upstream layer precedence expressed by order.
            const layerOrder = [
              "properties",
              "theme",
              "base",
              "clerk",
              "components",
              "utilities",
              "preview",
            ];
            const layers = new Map<string, typeof root.nodes>();
            root.walkAtRules("layer", (rule) => {
              if (rule.parent !== root) return;
              if (rule.nodes) {
                const nodes = layers.get(rule.params) ?? [];
                nodes.push(...rule.nodes);
                layers.set(rule.params, nodes);
              }
              rule.remove();
            });
            const nativeLayers = layerOrder.flatMap((name) => layers.get(name) ?? []);
            const unknownLayers = [...layers.keys()].filter((name) => !layerOrder.includes(name));
            if (unknownLayers.length)
              throw new Error(`Unknown native style layers: ${unknownLayers.join(", ")}`);
            root.prepend(nativeLayers);
            root.walkRules((rule) => {
              let parent = rule.parent;
              while (parent) {
                if (parent.type === "atrule" && /keyframes$/.test(parent.name)) return;
                parent = parent.parent?.type === "document" ? undefined : parent.parent;
              }
              const selector = parse(rule.selector, { context: "selectorList" });
              walk(selector, (node) => {
                if (
                  (node.type === "TypeSelector" && /^(html|body)$/.test(node.name)) ||
                  (node.type === "PseudoClassSelector" && node.name === "root")
                ) {
                  Object.assign(node, {
                    type: "PseudoClassSelector",
                    name: "scope",
                    children: null,
                  });
                }
              });
              rule.selector = generate(selector);
            });
            const nodes = [];
            for (const node of root.nodes.slice()) {
              if (node.type === "atrule" && /^(property|font-face|.*keyframes)$/.test(node.name))
                continue;
              node.remove();
              nodes.push(node);
            }
            root.append({ name: "scope", params: "(.t3-native-workbench)", nodes });
          },
        },
      ],
    },
  },
  define: { "import.meta.env.T3_CONVERSATION_EMBEDDED": "true" },
  resolve: {
    conditions: ["module", "production"],
    alias: {
      "@tanstack/react-router": path("../../apps/web/node_modules/@tanstack/react-router"),
      "gt-react": path("../../apps/web/node_modules/gt-react/dist/index.client.mjs"),
      "~": path("../../apps/web/src"),
      "@pierre/words/core": path("../../apps/web/node_modules/@pierre/words/dist/core.js"),
      "@pierre/words/wasm": path("../../apps/web/node_modules/@pierre/words/dist/words.wasm.mjs"),
      tailwindcss: path("../../apps/web/node_modules/tailwindcss"),
    },
  },
  worker: {
    format: "es",
    plugins: () => {
      return [
        {
          name: "conversation-self-contained-workers",
          outputOptions(options) {
            return { ...options, codeSplitting: false };
          },
        },
      ];
    },
  },
  build: {
    minify: true,
    outDir: path(process.env.T3_WORKBENCH_BUILD ? "./dist-workbench" : "./dist"),
    rollupOptions: { external: [/^react(?:\/|$)/, /^react-dom(?:\/|$)/] },
    lib: {
      entry: process.env.T3_WORKBENCH_BUILD
        ? { workbench: path("./src/workbench.ts") }
        : { index: path("./src/index.tsx"), ...i18nEntries },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
      cssFileName: "style",
    },
  },
});
