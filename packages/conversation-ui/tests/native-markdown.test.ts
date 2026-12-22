import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NativeChatMarkdown, ConversationComposer } from "../dist/index.js";

NodeTest.test("workbench artifact retains native layout and responsive utilities", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../dist-workbench/style.css", import.meta.url), "utf8");
  for (const selector of [
    ".hidden{",
    ".size-4{",
    ".justify-between{",
    ".bg-sidebar{",
    ".w-full{",
  ]) {
    NodeAssert.ok(css.includes(selector), `native workbench CSS requires ${selector}`);
  }
  NodeAssert.ok(css.includes("@media"), "native responsive layouts must be emitted");
  NodeAssert.ok(css.includes("@scope(.t3-native-workbench)"), "native CSS must stay host-scoped");
  NodeAssert.doesNotMatch(css, /@layer\b/, "host element rules must not outrank native utilities");
  NodeAssert.doesNotMatch(
    css,
    /:is\(\)/,
    "compiled selectors must not contain empty dark variants",
  );
  NodeAssert.match(css, /--find-match-foreground:/, "find highlights require theme-owned colors");
});

NodeTest.test("both native entries preserve the upstream React Compiler runtime", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  for (const output of ["dist", "dist-workbench"]) {
    const root = new URL(`../${output}/`, import.meta.url);
    const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
    const modules = await Promise.all(files.map((name) => readFile(new URL(name, root), "utf8")));
    NodeAssert.ok(
      modules.some((code) => /from\s*["']react\/compiler-runtime["']/.test(code)),
      `${output} must retain compiler memoization required by native render state`,
    );
    if (output === "dist-workbench") {
      NodeAssert.ok(
        modules.some((code) => /from\s*["']\.\.\/dist\/i18n\/runtime\.js["']/.test(code)),
        "workbench must use the conversation entry's locale owner",
      );
    }
  }
});

NodeTest.test("native Words renders headings, CJK, tables, fenced code and safe links", () => {
  const html = renderToStaticMarkup(
    createElement(NativeChatMarkdown, {
      text: "# 标题\n\n**你好。**文本\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n\n[bad](javascript:alert(1))",
    }),
  );
  NodeAssert.match(html, /<h1/);
  NodeAssert.match(html, /<strong>你好。<\/strong>/);
  NodeAssert.match(html, /<table/);
  NodeAssert.match(html, /const x = 1/);
  NodeAssert.doesNotMatch(html, /href="javascript:/);
});
NodeTest.test("streaming preserves native block rendering and the host link handler", () => {
  const html = renderToStaticMarkup(
    createElement(NativeChatMarkdown, {
      text: "First\n\n[artifact](artifact.txt)",
      isStreaming: true,
      components: {
        a: ({ children, href }) => createElement("a", { href, "data-host-link": true }, children),
      },
    }),
  );
  NodeAssert.match(html, /data-streaming/);
  NodeAssert.match(html, /data-host-link/);
  NodeAssert.match(html, /artifact.txt/);
});
NodeTest.test("composer uses the native Shell, Host and Main", () => {
  const html = renderToStaticMarkup(createElement(ConversationComposer, null, "Draft"));
  NodeAssert.match(html, /data-slot="composer-shell"/);
  NodeAssert.match(html, /data-slot="composer-host"/);
  NodeAssert.match(html, /data-chat-composer-main-surface="true"/);
});

// The same immutable artifact is consumed by Next SSR and the browser.
NodeTest.test("artifact keeps React external and worker URLs statically resolvable", async () => {
  const { readdir, readFile, access } = await import("node:fs/promises");
  const root = new URL("../dist/", import.meta.url);
  const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
  let workers = 0;
  for (const name of files) {
    const code = await readFile(new URL(name, root), "utf8");
    NodeAssert.doesNotMatch(code, /require\(["']react(?:-dom)?(?:\/[^"']+)?["']\)/);
    NodeAssert.doesNotMatch(code, /Symbol\.for\(["']react\.transitional\.element["']\)/);
    NodeAssert.doesNotMatch(code, /new URL\(\s*\/\* @vite-ignore \*\/\s*new URL/);
    NodeAssert.doesNotMatch(code, /new Worker\(new URL\([^\n]+import\.meta\.url\),/);
    for (const match of code.matchAll(
      /new Worker\(new URL\("(\.\/assets\/[^"\n]+)", import\.meta\.url\)\.href/g,
    )) {
      workers++;
      NodeAssert.ok(match[1]);
      await access(new URL(match[1], root));
    }
  }
  NodeAssert.ok(workers >= 2, "native worker assets must be emitted and referenced");
});

NodeTest.test("both entries leave bundled workers as static assets", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  for (const output of ["dist", "dist-workbench"]) {
    const root = new URL(`../${output}/`, import.meta.url);
    for (const name of (await readdir(root)).filter((entry) => entry.endsWith(".js"))) {
      const code = await readFile(new URL(name, root), "utf8");
      NodeAssert.doesNotMatch(code, /new Worker\(new URL\([^\n]+import\.meta\.url\),/);
    }
  }
});

NodeTest.test("native workers are self-contained for downstream static asset copying", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  for (const output of ["dist"]) {
    const root = new URL(`../${output}/assets/`, import.meta.url);
    const files = (await readdir(root)).filter((name) => /^worker-.*\.js$/.test(name));
    NodeAssert.ok(files.length > 0, "native workers must be emitted");
    for (const name of files) {
      const code = await readFile(new URL(name, root), "utf8");
      NodeAssert.doesNotMatch(
        code,
        /(?:import\s*\(\s*|from\s*)["'\x60]\.\.?\//,
        `${output}/assets/${name} must not depend on sibling modules`,
      );
    }
  }
});

NodeTest.test("workbench shared modules and workers resolve within the artifact", async () => {
  const { readdir, readFile, access } = await import("node:fs/promises");
  const root = new URL("../dist-workbench/", import.meta.url);
  const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
  let shared = 0;
  for (const name of files) {
    const code = await readFile(new URL(name, root), "utf8");
    for (const match of code.matchAll(
      /new URL\(\s*["'](assets\/[^"']+)["'],\s*import\.meta\.url\s*\)/g,
    )) {
      NodeAssert.fail(`${name}: worker asset URL must use an explicit relative path: ${match[1]}`);
    }
    for (const match of code.matchAll(
      /(?:import\s*\(\s*|from\s*|new URL\s*\(\s*)["'\x60](\.\.\/dist\/assets\/[^"'\x60$]+)["'\x60]/g,
    )) {
      shared++;
      NodeAssert.ok(match[1]);
      await access(new URL(match[1], root));
    }
  }
  NodeAssert.ok(shared > 0, "workbench must reference shared conversation assets");
});
