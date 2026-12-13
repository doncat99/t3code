// @ts-nocheck Build-time archive helper intentionally uses Node APIs.
// oxlint-disable effecttsgo/node-builtin-import -- Artifact inventory uses Node streams and synchronous Git subprocesses outside an Effect runtime.
/* oxlint-disable t3code/namespace-node-imports -- archive builder uses Node filesystem APIs */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

export async function fileDigest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function runtimeInventory(root: string) {
  const files: { path: string; size: number; sha256: string }[] = [];
  async function visit(relative: string): Promise<void> {
    for (const name of (await readdir(join(root, relative))).sort()) {
      const path = relative ? `${relative}/${name}` : name;
      const stat = await lstat(join(root, path));
      if (stat.isDirectory()) await visit(path);
      else if (stat.isFile())
        files.push({ path, size: stat.size, sha256: await fileDigest(join(root, path)) });
      else throw new Error(`Runtime inventory requires ordinary files: ${path}`);
    }
  }
  await visit("");
  return files;
}

export async function runtimeSourceIdentity(repoRoot: string) {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repoRoot, maxBuffer: 32 * 1024 * 1024 });
  const sourceHash = createHash("sha256");
  sourceHash.update(git("ls-files", "--stage", "-z"));
  const paths = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .toString()
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const path of new Set(paths)) {
    sourceHash.update(`${path}\0`);
    try {
      sourceHash.update(await readFile(join(repoRoot, path)));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "EISDIR") throw error;
      sourceHash.update(code === "EISDIR" ? "gitlink\0" : "deleted\0");
    }
    sourceHash.update("\0");
  }
  return {
    commit: git("rev-parse", "HEAD").toString().trim(),
    dirty: git("status", "--porcelain").byteLength > 0,
    sha256: sourceHash.digest("hex"),
  };
}

export async function writeRuntimeManifest(input: {
  root: string;
  repoRoot: string;
  version: string;
  target: string;
  executable: string;
}) {
  const manifest = {
    schemaVersion: 1,
    version: input.version,
    target: input.target,
    executable: input.executable,
    source: await runtimeSourceIdentity(input.repoRoot),
    files: await runtimeInventory(input.root),
  };
  await writeFile(join(input.root, "t3-runtime.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
