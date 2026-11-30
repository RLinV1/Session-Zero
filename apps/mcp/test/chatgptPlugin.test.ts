import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { STUDIO_TOOLS } from "../src/buildTools";

const SCRIPT = fileURLToPath(new URL("../../../scripts/package-chatgpt-plugin.mjs", import.meta.url));
const PACKAGE = fileURLToPath(new URL("../../../integrations/chatgpt-plugin/", import.meta.url));

/** Just enough of plugin.json and mcp.json for the tests to break them. */
type Ui = Record<string, unknown> & { longDescription: string };
type Case = Record<string, unknown> & { tools_triggered: string };
type Plugin = { extensions: { "com.openai": { interface: Ui; review: { test_cases: { positive: Case[]; negative: Case[] } } } } };
type Server = Record<string, unknown> & { extensions: { "com.openai": { auth: { client: Record<string, unknown> } } } };
type Mcp = { mcpServers: Record<string, Server> };

/** Runs the package check on a folder and returns its exit status and output. */
function check(root = PACKAGE) {
  try {
    return { status: 0, output: execFileSync(process.execPath, [SCRIPT, "--check", "--root", root], { encoding: "utf8", stdio: "pipe" }) };
  } catch (err) {
    const { status, stderr } = err as { status: number; stderr: string };
    return { status, output: stderr };
  }
}

/** The ChatGPT directory package for Studio (FR-GM-26, FR-GM-27): what OpenAI's "Submit plugins" page asks of it. */
describe("the ChatGPT plugin package (FR-GM-26, FR-GM-27)", () => {
  const copies: string[] = [];
  afterEach(() => { for (const dir of copies.splice(0)) rmSync(dir, { recursive: true, force: true }); });
  /** A copy of the package with plugin.json and mcp.json changed by `change`. */
  function brokenCopy(change: (plugin: Plugin, mcp: Mcp) => void) {
    const dir = mkdtempSync(join(tmpdir(), "chatgpt-plugin-"));
    copies.push(dir);
    cpSync(PACKAGE, dir, { recursive: true });
    const plugin = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8")) as Plugin;
    const mcp = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")) as Mcp;
    change(plugin, mcp);
    writeFileSync(join(dir, "plugin.json"), JSON.stringify(plugin));
    writeFileSync(join(dir, "mcp.json"), JSON.stringify(mcp));
    return dir;
  }

  it("passes the check as committed: Studio's HTTPS address, DCR sign-in, the four links and a square icon", () => {
    const { status, output } = check();
    expect(output).toContain("plugin.json, mcp.json, assets/icon.png");
    expect(status).toBe(0);
    const mcp = JSON.parse(readFileSync(join(PACKAGE, "mcp.json"), "utf8"));
    expect(mcp.mcpServers["session-zero-studio"]).toEqual({
      type: "streamable-http", url: "https://sessionzero.codes/mcp/studio",
      extensions: { "com.openai": { auth: { type: "oauth", client: { mode: "dcr" } } } },
    });
    const ui = JSON.parse(readFileSync(join(PACKAGE, "plugin.json"), "utf8")).extensions["com.openai"].interface;
    expect(ui).toMatchObject({
      developerName: "Christos Psimadas", websiteURL: "https://sessionzero.codes", supportURL: "https://sessionzero.codes/privacy#contact",
      privacyPolicyURL: "https://sessionzero.codes/privacy", termsOfServiceURL: "https://sessionzero.codes/terms",
    });
  });

  it("refuses a name with Plugin or MCP, pricing text, a header, a client secret or reviewer credentials", () => {
    const { status, output } = check(brokenCopy((plugin, mcp) => {
      const ui = plugin.extensions["com.openai"].interface;
      ui.displayName = "Session Zero MCP Plugin";
      ui.longDescription += " Free trial included.";
      ui.test_credentials = { login: "reviewer@example.test" };
      const server = mcp.mcpServers["session-zero-studio"]!;
      server.headers = { authorization: "Bearer x" };
      server.extensions["com.openai"].auth.client.clientSecret = "s";
    }));
    expect(status).toBe(1);
    expect(output).toContain('interface.displayName must not say "Plugin" or "MCP"');
    expect(output).toMatch(/must not mention pricing/);
    expect(output).toMatch(/test_credentials: not allowed/);
    expect(output).toMatch(/headers are rejected/);
    expect(output).toMatch(/clientSecret: not allowed/);
  });

  it("refuses another server address, a non-https link, too-long listing text and a developer name that differs from the author", () => {
    const { status, output } = check(brokenCopy((plugin, mcp) => {
      const ui = plugin.extensions["com.openai"].interface;
      ui.shortDescription = "x".repeat(31);
      ui.supportURL = "http://sessionzero.codes/privacy";
      ui.developerName = "Someone Else";
      mcp.mcpServers["session-zero-studio"]!.url = "https://sessionzero.codes/mcp/build";
    }));
    expect(status).toBe(1);
    expect(output).toContain("interface.shortDescription is 31 characters; at most 30");
    expect(output).toContain("interface.supportURL must be https");
    expect(output).toContain("must both be the verified developer identity");
    expect(output).toContain("the MCP server must be https://sessionzero.codes/mcp/studio");
  });

  it("names only real Studio tools in the test cases, and covers the main ones", () => {
    const plugin = JSON.parse(readFileSync(join(PACKAGE, "plugin.json"), "utf8")) as Plugin;
    const named = plugin.extensions["com.openai"].review.test_cases.positive.flatMap((c) => c.tools_triggered.split(", "));
    expect(named.filter((name) => !STUDIO_TOOLS.includes(name))).toEqual([]);
    expect(named).toEqual(expect.arrayContaining(["studio_open", "save_map_setup", "save_encounter", "studio_submit_correction", "check_build"]));
  });

  it("refuses a missing test case, a case with no expected result and an attachment that isn't https", () => {
    const { status, output } = check(brokenCopy((plugin) => {
      const { positive, negative } = plugin.extensions["com.openai"].review.test_cases;
      negative.pop();
      delete positive[0]!.expected_behavior;
      positive[1]!.file_attachment_urls = ["http://example.test/map.png"];
    }));
    expect(status).toBe(1);
    expect(output).toContain("review.test_cases.negative needs exactly 3 cases, not 2");
    expect(output).toContain("review.test_cases.positive[0].expected_behavior is required");
    expect(output).toContain("review.test_cases.positive[1].file_attachment_urls must be https");
  });
});
