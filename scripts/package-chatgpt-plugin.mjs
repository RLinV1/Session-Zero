#!/usr/bin/env node
// Checks the ChatGPT plugin package in integrations/chatgpt-plugin against OpenAI's "Submit plugins"
// rules (FR-GM-26, FR-GM-27), then zips it for upload. `--check` only checks.
//
//   npm run package:chatgpt-plugin            # check, then write integrations/chatgpt-plugin/dist/session-zero-studio.zip
//   node scripts/package-chatgpt-plugin.mjs --check [--root <folder>]
//
// The ZIP holds plugin.json, mcp.json and the icons at its root, and nothing else. The test cases are in
// plugin.json: OpenAI's portal shows them read-only. The demo video and reviewer access are entered there.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// `--root <dir>` checks another copy of the folder (the tests use it); the default is the committed package.
const rootArg = process.argv.indexOf("--root");
const ROOT = rootArg > 0 ? resolve(process.argv[rootArg + 1]) : join(dirname(fileURLToPath(import.meta.url)), "..", "integrations", "chatgpt-plugin");
const STUDIO_URL = "https://sessionzero.codes/mcp/studio";
const ZIP = join(ROOT, "dist", "session-zero-studio.zip");
/** Files in the folder that are not uploaded. */
const NOT_PACKAGED = new Set(["README.md", "dist", "review"]);

const problems = [];
const problem = (message) => problems.push(message);
const readJson = (name) => JSON.parse(readFileSync(join(ROOT, name), "utf8"));

const plugin = readJson("plugin.json");
const mcp = readJson("mcp.json");
const ui = plugin.extensions?.["com.openai"]?.interface ?? {};

function text(path, value, max, { required = true } = {}) {
  if (value === undefined && !required) return;
  if (typeof value !== "string" || value.trim() === "") return problem(`${path} is required`);
  if (value.length > max) problem(`${path} is ${value.length} characters; at most ${max}`);
}
function httpsUrl(path, value, max) {
  text(path, value, max);
  if (typeof value !== "string") return;
  let url;
  try { url = new URL(value); } catch { return problem(`${path} is not a URL`); }
  if (url.protocol !== "https:") problem(`${path} must be https`);
  if (url.username || url.password) problem(`${path} must not hold credentials`);
}

// ---------- plugin.json ----------
if (plugin.$schema !== "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json") problem("plugin.json $schema must be the Agent Plugins 1.0.0 schema");
text("name", plugin.name, 64);
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plugin.name ?? "")) problem("name must be lowercase letters, numbers and single hyphens");
if (!/^\d+\.\d+\.\d+$/.test(plugin.version ?? "")) problem("version must be a semantic version such as 1.0.0");
text("description", plugin.description, 4000);
text("author.name", plugin.author?.name, 120);
httpsUrl("author.url", plugin.author?.url, 2048);
httpsUrl("homepage", plugin.homepage, 2048);
if ((plugin.keywords ?? []).length > 25) problem("keywords: at most 25");

text("interface.displayName", ui.displayName, 30);
text("interface.shortDescription", ui.shortDescription, 30);
text("interface.longDescription", ui.longDescription, 4000);
text("interface.developerName", ui.developerName, 80);
// The listing shows the verified identity; the manifest must agree with it, and with the author.
if (ui.developerName !== plugin.author?.name) problem("interface.developerName and author.name must both be the verified developer identity");
text("interface.category", ui.category, 100);
if (!Array.isArray(ui.capabilities) || ui.capabilities.length > 20 || ui.capabilities.some((c) => typeof c !== "string" || c.length > 120)) {
  problem("interface.capabilities must be an array of at most 20 strings of at most 120 characters");
}
for (const field of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) httpsUrl(`interface.${field}`, ui[field], 1024);
const prompts = ui.defaultPrompt === undefined ? [] : [ui.defaultPrompt].flat();
if (prompts.length > 3 || new Set(prompts).size !== prompts.length) problem("interface.defaultPrompt: at most 3 different prompts");
for (const prompt of prompts) {
  text("interface.defaultPrompt[]", prompt, 128);
  if (/@\w/.test(prompt)) problem("interface.defaultPrompt must not @mention an app");
}

/** WCAG relative luminance of #RRGGBB. */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
for (const [field, against, name] of [["brandColor", "#ffffff", "white"], ["brandColorDark", "#212121", "#212121"]]) {
  const color = ui[field];
  if (color === undefined) continue;
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) { problem(`interface.${field} must be #RRGGBB`); continue; }
  if (contrast(luminance(color), luminance(against)) < 2) problem(`interface.${field} needs at least 2:1 contrast against ${name}`);
}
if (ui.brandColor && !ui.brandColorDark && contrast(luminance(ui.brandColor), luminance("#212121")) < 2) problem("interface.brandColor needs at least 2:1 against #212121 when no brandColorDark is given");

// ---------- review test cases ----------
const review = plugin.extensions?.["com.openai"]?.review ?? {};
for (const [kind, count, required] of [["positive", 5, ["description", "prompt", "tools_triggered", "expected_behavior"]], ["negative", 3, ["description", "prompt"]]]) {
  const cases = review.test_cases?.[kind] ?? [];
  if (cases.length !== count) problem(`review.test_cases.${kind} needs exactly ${count} cases, not ${cases.length}`);
  cases.forEach((testCase, i) => {
    for (const field of required) text(`review.test_cases.${kind}[${i}].${field}`, testCase[field], 4000);
    for (const url of testCase.file_attachment_urls ?? []) httpsUrl(`review.test_cases.${kind}[${i}].file_attachment_urls`, url, 2048);
  });
}

// The guidelines: no "Plugin" or "MCP" in the name, no pricing or promotions in the listing.
for (const [field, value] of [["name", plugin.name], ["interface.displayName", ui.displayName], ["interface.shortDescription", ui.shortDescription]]) {
  if (/plugin|\bmcp\b/i.test(value ?? "")) problem(`${field} must not say "Plugin" or "MCP"`);
}
const listing = [plugin.description, ui.shortDescription, ui.longDescription, ...prompts, ...(ui.capabilities ?? [])].join("\n");
const pricing = listing.match(/\b(free|trial|price|pricing|priced|subscription|subscribe|discount|promo(tion)?|upgrade|premium|paid|cost)s?\b|[$€£]\s?\d/i);
if (pricing) problem(`the listing must not mention pricing or promotions ("${pricing[0]}")`);

/** Every key anywhere in a JSON value. */
function keys(value, path = "") {
  if (Array.isArray(value)) return value.flatMap((item, i) => keys(item, `${path}[${i}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => [[`${path}${path ? "." : ""}${k}`, k, v], ...keys(v, `${path}${path ? "." : ""}${k}`)]);
  return [];
}
const FORBIDDEN = ["test_credentials", "reviewer_instructions", "clientSecret", "clientId", "client_secret", "password", "token", "apiKey", "hooks", "apps"];
for (const [path, key, value] of [...keys(plugin).map((k) => ["plugin.json " + k[0], k[1], k[2]]), ...keys(mcp).map((k) => ["mcp.json " + k[0], k[1], k[2]])]) {
  if (FORBIDDEN.includes(key)) problem(`${path}: not allowed in a submitted package`);
  if (key === "headers" && value && Object.keys(value).length > 0) problem(`${path}: server headers are rejected for public submission`);
}

// ---------- icons ----------
/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(bytes) {
  const signature = "89504e470d0a1a0a";
  if (bytes.subarray(0, 8).toString("hex") !== signature || bytes.subarray(12, 16).toString("ascii") !== "IHDR") return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
const icons = new Set();
for (const field of ["logo", "composerIcon", "logoDark", "composerIconDark"]) {
  const ref = ui[field];
  if (ref === undefined) {
    if (field === "logo" || field === "composerIcon") problem(`interface.${field} is required`);
    continue;
  }
  if (typeof ref !== "string" || !ref.startsWith("./")) { problem(`interface.${field} must be a ./ relative path`); continue; }
  const file = normalize(join(ROOT, ref));
  if (!file.startsWith(ROOT + sep)) { problem(`interface.${field} points outside the package`); continue; }
  if (!existsSync(file)) { problem(`interface.${field}: ${ref} is missing`); continue; }
  const bytes = readFileSync(file);
  if (bytes.length > 5 * 1024 * 1024) problem(`${ref} is over 5 MiB`);
  const size = pngSize(bytes);
  if (!size) problem(`${ref} must be a PNG`);
  else if (size.width !== size.height || size.width < 48 || size.width > 4096) problem(`${ref} is ${size.width}x${size.height}; it must be square, 48 to 4096 px`);
  icons.add(relative(ROOT, file));
}

// ---------- mcp.json ----------
if (mcp.$schema !== "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json") problem("mcp.json $schema must be the Agent Plugins 1.0.0 MCP schema");
const servers = Object.values(mcp.mcpServers ?? {});
if (servers.length !== 1) problem("mcp.json must name exactly one MCP server");
for (const server of servers) {
  if (server.type !== "streamable-http") problem("the MCP server must be streamable-http");
  if (server.url !== STUDIO_URL) problem(`the MCP server must be ${STUDIO_URL}`);
  const auth = server.extensions?.["com.openai"]?.auth;
  if (auth?.type !== "oauth" || auth?.client?.mode !== "dcr") problem("the MCP server must use OAuth with dynamic client registration (client.mode dcr)");
}

// ---------- contents ----------
const packaged = ["plugin.json", "mcp.json", ...icons];
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const rel = relative(ROOT, path);
    if (dir === ROOT && NOT_PACKAGED.has(name)) return [];
    return statSync(path).isDirectory() ? walk(path) : [rel];
  });
}
for (const extra of walk(ROOT).filter((file) => !packaged.includes(file))) problem(`${extra} is in the package folder but not referenced; remove it or list it in NOT_PACKAGED`);

if (problems.length > 0) {
  console.error(`The ChatGPT plugin package has ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) {
  console.log(`The ChatGPT plugin package is ready: ${packaged.join(", ")}`);
  process.exit(0);
}
mkdirSync(dirname(ZIP), { recursive: true });
rmSync(ZIP, { force: true });
// -X leaves out extra file attributes; the files sit at the ZIP's root.
execFileSync("zip", ["-X", "-q", ZIP, ...packaged], { cwd: ROOT, stdio: "inherit" });
console.log(`Wrote ${relative(process.cwd(), ZIP)} (${statSync(ZIP).size} bytes): ${packaged.join(", ")}`);
