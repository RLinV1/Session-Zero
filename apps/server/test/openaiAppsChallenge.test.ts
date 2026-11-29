import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { OPENAI_APPS_CHALLENGE_PATH, openaiAppsChallengeFromEnv } from "../src/http/openaiAppsChallenge";
import { MemoryRoomStore } from "../src/store/memoryRoomStore";
import { startServer } from "./helpers";

/** OpenAI's plugin domain verification (FR-GM-26): the exact token as plain text, or 404. Synthetic tokens only. */
describe("the OpenAI apps domain challenge (FR-GM-26)", () => {
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it("answers with the exact token as text/plain and nothing else", async () => {
    server = await startServer(new MemoryRoomStore(), { openaiAppsChallengeToken: "test-challenge_Token.123" });
    const res = await fetch(`${server.base}${OPENAI_APPS_CHALLENGE_PATH}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain(;|$)/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("test-challenge_Token.123");
  });

  it("answers 404 when no token is set", async () => {
    server = await startServer(new MemoryRoomStore(), { openaiAppsChallengeToken: null });
    const res = await fetch(`${server.base}${OPENAI_APPS_CHALLENGE_PATH}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).not.toContain("test-challenge");
  });

  it("reads the token from the environment, trimmed, and refuses one that isn't a single token", () => {
    expect(openaiAppsChallengeFromEnv(undefined)).toBeNull();
    expect(openaiAppsChallengeFromEnv("  ")).toBeNull();
    expect(openaiAppsChallengeFromEnv(" abc123 \n")).toBe("abc123");
    for (const bad of ["two words", "line\nbreak", "x".repeat(513), "tab\there"]) {
      expect(() => openaiAppsChallengeFromEnv(bad)).toThrow(/OPENAI_APPS_CHALLENGE_TOKEN/);
      try { openaiAppsChallengeFromEnv(bad); } catch (err) { expect((err as Error).message).not.toContain(bad); }
    }
  });

  it("is routed to the app server by Caddy and by the dev proxy, never to the web app's index.html", () => {
    const caddyfile = readFileSync(new URL("../../../deploy/Caddyfile", import.meta.url), "utf8");
    const backend = caddyfile.split("\n").find((line) => line.trimStart().startsWith("@backend path "));
    expect(backend?.split(/\s+/)).toContain(OPENAI_APPS_CHALLENGE_PATH);
    const vite = readFileSync(new URL("../../web/vite.config.ts", import.meta.url), "utf8");
    expect(vite).toContain(`"${OPENAI_APPS_CHALLENGE_PATH}"`);
  });
});
