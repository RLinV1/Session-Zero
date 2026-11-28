import type { Express } from "express";

/** Where OpenAI's plugin portal checks that we control the MCP server's domain (FR-GM-26). */
export const OPENAI_APPS_CHALLENGE_PATH = "/.well-known/openai-apps-challenge";

/** Printable ASCII with no spaces: what a portal token looks like, and nothing that could split the body. */
const TOKEN = /^[\x21-\x7e]{1,512}$/;

/**
 * `OPENAI_APPS_CHALLENGE_TOKEN`, the domain-verification token shown in OpenAI's portal. Unset or
 * empty means the route answers 404. A value that can't be a token stops startup, and the error never
 * repeats the value.
 */
export function openaiAppsChallengeFromEnv(value = process.env.OPENAI_APPS_CHALLENGE_TOKEN): string | null {
  const token = value?.trim() ?? "";
  if (token === "") return null;
  if (!TOKEN.test(token)) throw new Error("OPENAI_APPS_CHALLENGE_TOKEN must be the portal's token alone: up to 512 printable characters, with no spaces or line breaks");
  return token;
}

/**
 * Answers with the exact token as plain text and nothing else: no JSON, no list and no trailing
 * newline, as the portal requires. Caddy sends this path here (deploy/Caddyfile `@backend`) so the
 * web app's index.html never answers it.
 */
export function registerOpenAiAppsChallenge(app: Express, token: string | null) {
  app.get(OPENAI_APPS_CHALLENGE_PATH, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/plain");
    if (token === null) return void res.status(404).send("Not found");
    res.send(token);
  });
}
