/**
 * The vendors' own install scripts for the CLIs T3 Code can set up on first run. The server runs
 * these and the clients show them, so both read this one table. None needs Node or sudo.
 */
const VENDOR_CLI_INSTALL_COMMANDS = {
  claudeAgent: {
    binary: "claude",
    posix:
      't3_install_file=$(mktemp) || exit 1; trap \'rm -f "$t3_install_file"\' EXIT; t3_install_url=$(curl -fsSL -o "$t3_install_file" -w \'%{url_effective}\' https://claude.ai/install.sh) || exit 1; case "$t3_install_url" in https://claude.com/app-unavailable-in-region*) echo T3_CLAUDE_INSTALL_REGION_UNAVAILABLE >&2; exit 1 ;; esac; bash "$t3_install_file"',
    windows:
      "$ErrorActionPreference='Stop'; $t3Response=Invoke-WebRequest -UseBasicParsing https://claude.ai/install.ps1; $t3Url=if ($t3Response.BaseResponse.ResponseUri) { $t3Response.BaseResponse.ResponseUri.AbsoluteUri } else { $t3Response.BaseResponse.RequestMessage.RequestUri.AbsoluteUri }; if ($t3Url -like 'https://claude.com/app-unavailable-in-region*') { [Console]::Error.WriteLine('T3_CLAUDE_INSTALL_REGION_UNAVAILABLE'); exit 1 }; Invoke-Expression $t3Response.Content",
  },
  codex: {
    binary: "codex",
    // CODEX_NON_INTERACTIVE skips the script's "Start Codex now?" prompt.
    posix: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
    windows: "$env:CODEX_NON_INTERACTIVE='1'; irm https://chatgpt.com/codex/install.ps1 | iex",
  },
  antigravity: {
    binary: "agy",
    posix: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    windows: "irm https://antigravity.google/cli/install.ps1 | iex",
  },
} as const;

export type VendorCliInstallDriver = keyof typeof VENDOR_CLI_INSTALL_COMMANDS;

function isVendorCliInstallDriver(driver: string): driver is VendorCliInstallDriver {
  return Object.hasOwn(VENDOR_CLI_INSTALL_COMMANDS, driver);
}

export function vendorCliInstallCommand(
  driver: VendorCliInstallDriver,
  platform: "darwin" | "linux" | "windows" | "unknown",
): string {
  const commands = VENDOR_CLI_INSTALL_COMMANDS[driver];
  return platform === "windows" ? commands.windows : commands.posix;
}

export function vendorCliBinary(driver: VendorCliInstallDriver): string {
  return VENDOR_CLI_INSTALL_COMMANDS[driver].binary;
}

/**
 * Where each script puts its CLI, given the env the script runs with. None of them changes the
 * PATH of a process that is already running, so the server appends these to the PATH it gives
 * providers.
 */
function vendorCliInstallDirectory(
  driver: VendorCliInstallDriver,
  input: {
    readonly platform: NodeJS.Platform;
    readonly home: string;
    readonly env: NodeJS.ProcessEnv;
  },
): string {
  const windows = input.platform === "win32";
  const read = (name: string) =>
    (windows
      ? Object.entries(input.env).findLast(([key]) => key.toUpperCase() === name)?.[1]
      : input.env[name]
    )?.trim() || undefined;
  if (!windows) return `${read("HOME") ?? input.home}/.local/bin`;
  const profile = read("USERPROFILE") ?? input.home;
  const localAppData = read("LOCALAPPDATA") ?? `${profile}\\AppData\\Local`;
  switch (driver) {
    case "claudeAgent":
      return `${profile}\\.local\\bin`;
    case "codex":
      return `${localAppData}\\Programs\\OpenAI\\Codex\\bin`;
    case "antigravity":
      return `${localAppData}\\agy\\bin`;
  }
}

export function vendorCliInstallDirectories(input: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
}): ReadonlyArray<string> {
  const drivers = Object.keys(VENDOR_CLI_INSTALL_COMMANDS).filter(isVendorCliInstallDriver);
  return [...new Set(drivers.map((driver) => vendorCliInstallDirectory(driver, input)))];
}
