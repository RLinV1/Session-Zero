import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "../securityHeaders";

const caddyfile = readFileSync(new URL("../../../deploy/Caddyfile", import.meta.url), "utf8");

describe("security headers (security-review-findings)", () => {
  it("the Caddyfile holds every header name and value from the constant", () => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(caddyfile).toContain(`${name} "${value}"`);
    }
  });

  it("forbids framing and requires HSTS", () => {
    expect(SECURITY_HEADERS["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(SECURITY_HEADERS["X-Frame-Options"]).toBe("DENY");
    expect(SECURITY_HEADERS["Strict-Transport-Security"]).toContain("max-age=");
    expect(caddyfile).toContain("Strict-Transport-Security");
    expect(caddyfile).toContain('X-Frame-Options "DENY"');
  });

  it("never allows eval", () => {
    expect(caddyfile).not.toContain("unsafe-eval");
    expect(JSON.stringify(SECURITY_HEADERS)).not.toContain("unsafe-eval");
  });

  // Without the shim Pixi's renderer needs eval, so under this CSP it fails to start. The home
  // page's attack stage did, and showed "needs WebGL" in production only: dev sends no CSP.
  it("every module that starts a Pixi app loads Pixi's no-eval shim", () => {
    const src = new URL("../src/", import.meta.url);
    const starters = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => /new Application\(/.test(readFileSync(new URL(file, src), "utf8")));
    expect(starters.length).toBeGreaterThan(0);
    for (const file of starters) {
      expect(readFileSync(new URL(file, src), "utf8"), file).toContain('import "pixi.js/unsafe-eval";');
    }
  });
});
