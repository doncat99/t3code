// @ts-nocheck Build-time helper test intentionally uses Node APIs.
// oxlint-disable effecttsgo/node-builtin-import -- Inventory tests exercise native filesystem and Git archive boundaries.
/* oxlint-disable t3code/namespace-node-imports -- test exercises Node filesystem APIs */
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { runtimeInventory, runtimeSourceIdentity } from "./runtime-inventory.ts";

test("inventories content deterministically and rejects links outside the artifact", async () => {
  const root = await mkdtemp(join(tmpdir(), "t3-inventory-"));
  try {
    await mkdir(join(root, "client"));
    await writeFile(join(root, "client/index.html"), "abc");
    expect(await runtimeInventory(root)).toEqual([
      {
        path: "client/index.html",
        size: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      },
    ]);
    await symlink(tmpdir(), join(root, "outside"));
    await expect(runtimeInventory(root)).rejects.toThrow("ordinary files");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("source identity captures tracked, untracked and deleted source without build outputs", async () => {
  const root = await mkdtemp(join(tmpdir(), "t3-source-identity-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q");
    await writeFile(join(root, ".gitignore"), "dist/\n");
    await writeFile(join(root, "source.ts"), "original");
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "fixture",
    );
    const clean = await runtimeSourceIdentity(root);
    expect(clean.dirty).toBe(false);
    expect(await runtimeSourceIdentity(root)).toEqual(clean);
    await mkdir(join(root, "dist"));
    await writeFile(join(root, "dist/output.js"), "build");
    expect(await runtimeSourceIdentity(root)).toEqual(clean);
    await writeFile(join(root, "source.ts"), "edited");
    const edited = await runtimeSourceIdentity(root);
    expect(edited.dirty).toBe(true);
    expect(edited.sha256).not.toBe(clean.sha256);
    await writeFile(join(root, "new.ts"), "new source");
    const added = await runtimeSourceIdentity(root);
    expect(added.sha256).not.toBe(edited.sha256);
    await rm(join(root, "source.ts"));
    expect((await runtimeSourceIdentity(root)).sha256).not.toBe(added.sha256);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
