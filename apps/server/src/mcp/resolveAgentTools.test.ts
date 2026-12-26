import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { describe, expect, it } from "vite-plus/test";

import { listAgentTools, resolveAgentTools } from "./resolveAgentTools.ts";
import {
  MCP_NATIVE_PROJECT_ID_ENV,
  MCP_NATIVE_THREAD_ID_ENV,
} from "@t3tools/provider-core/server/mcpSession";

const projectId = ProjectId.make("project-a");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");

const skill = (name: string, enabled = true) => ({ name, path: `/skills/${name}`, enabled });
const provider = (
  instanceId: ProviderInstanceId,
  skills: ReturnType<typeof skill>[],
): ServerProvider => ({ instanceId, skills }) as unknown as ServerProvider;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    github: {
      enabled: false,
      transport: { type: "http", url: "https://api.example.com/mcp", headers: [] },
    },
    docs: {
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["docs.mjs"], env: [] },
    },
  },
  disabledSkills: ["grill-me"],
  projectSettingsOverrides: {
    [projectId]: {
      mcpServers: {
        tracker: {
          enabled: true,
          transport: { type: "stdio", command: "tracker-mcp", args: [], env: [] },
        },
      },
    },
  },
} satisfies ServerSettings;

describe("listAgentTools", () => {
  it("shows the thread's switches next to what settings give", () => {
    const overrides = { mcpServers: { github: true, docs: false }, skills: { "grill-me": true } };
    const listed = listAgentTools({
      settings,
      projectId,
      overrides,
      providers: [
        provider(claude, [skill("grill-me"), skill("Review"), skill("off-in-provider", false)]),
        provider(codex, [skill("review")]),
      ],
    });

    expect(listed.mcpServers).toEqual([
      {
        name: "docs",
        summary: "node docs.mjs",
        definedBy: "settings",
        settingsEnabled: true,
        enabled: false,
      },
      {
        name: "github",
        summary: "https://api.example.com/mcp",
        definedBy: "settings",
        settingsEnabled: false,
        enabled: true,
      },
      {
        name: "tracker",
        summary: "tracker-mcp",
        definedBy: "project",
        settingsEnabled: true,
        enabled: true,
      },
    ]);
    // Skills are one row per name across providers; one a provider turned off is not offered.
    expect(listed.skills).toEqual([
      { name: "grill-me", providers: [claude], settingsEnabled: false, enabled: true },
      { name: "Review", providers: [claude, codex], settingsEnabled: true, enabled: true },
    ]);
    // Sessions get the same answer the list shows.
    expect(
      resolveAgentTools(settings, projectId, overrides).servers.map((server) => server.name),
    ).toEqual(["github", "tracker"]);
  });
});

describe("resolveAgentTools", () => {
  it("turns off only the agents' own servers, never one T3 gives them", () => {
    const off = { ...settings, disabledAgentMcpServers: ["figma", "docs", "tracker", "figma"] };
    const tools = resolveAgentTools(off, projectId);
    expect(tools.disabledAgentMcpServers).toEqual(["figma"]);
    expect(tools.servers.map((server) => server.name)).toEqual(["docs", "tracker"]);
    // The notice and every project agree: a name T3 defines in a project is never "turned off".
    expect(resolveAgentTools(off, null).disabledAgentMcpServers).toEqual(["figma"]);
    expect(["figma", "docs", "tracker"].filter((name) => isAgentMcpServerOff(off, name))).toEqual([
      "figma",
    ]);
  });

  it("injects the actual native Project and thread only into opted-in stdio sessions", () => {
    const configured = {
      ...settings,
      mcpServers: {
        ...settings.mcpServers,
        ontoscience: {
          enabled: true,
          threadContext: true,
          transport: {
            type: "stdio" as const,
            command: "os",
            args: ["mcp"],
            env: [
              { name: MCP_NATIVE_PROJECT_ID_ENV, value: "caller-project", sensitive: false },
              { name: MCP_NATIVE_THREAD_ID_ENV, value: "caller-thread", sensitive: false },
            ],
          },
        },
      },
    } satisfies ServerSettings;
    const first = resolveAgentTools(configured, projectId, undefined, {
      projectId,
      threadId: ThreadId.make("thread-one"),
    }).servers.find((server) => server.name === "ontoscience");
    const second = resolveAgentTools(configured, projectId, undefined, {
      projectId,
      threadId: ThreadId.make("thread-two"),
    }).servers.find((server) => server.name === "ontoscience");
    expect(first?.transport).toMatchObject({
      type: "stdio",
      env: [
        { name: MCP_NATIVE_PROJECT_ID_ENV, value: projectId, sensitive: false },
        { name: MCP_NATIVE_THREAD_ID_ENV, value: "thread-one", sensitive: false },
      ],
    });
    expect(second?.transport).toMatchObject({
      type: "stdio",
      env: [
        { name: MCP_NATIVE_PROJECT_ID_ENV, value: projectId, sensitive: false },
        { name: MCP_NATIVE_THREAD_ID_ENV, value: "thread-two", sensitive: false },
      ],
    });
  });

  it("fails closed for opted-in MCP servers without identity or on HTTP transport", () => {
    const configured = {
      ...settings,
      mcpServers: {
        ...settings.mcpServers,
        ontoscience: {
          enabled: true,
          threadContext: true,
          transport: { type: "stdio" as const, command: "os", args: [], env: [] },
        },
        remote: {
          enabled: true,
          threadContext: true,
          transport: { type: "http" as const, url: "https://example.test/mcp", headers: [] },
        },
      },
    } satisfies ServerSettings;
    expect(
      resolveAgentTools(configured, projectId).servers.map((server) => server.name),
    ).not.toContain("ontoscience");
    expect(
      resolveAgentTools(configured, projectId, undefined, {
        projectId,
        threadId: ThreadId.make("thread-one"),
      }).servers.map((server) => server.name),
    ).not.toContain("remote");
  });
});
