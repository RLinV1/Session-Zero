# Session Zero Studio: ChatGPT plugin package

What we upload to OpenAI's plugin directory (task 7.3 of `openspec/changes/interactive-ai-scene-studio`;
FR-GM-26, FR-GM-27). It follows OpenAI's [Submit plugins](https://developers.openai.com/plugins/deploy/submission.md)
page as checked on 2026-11-28.

- `plugin.json`: the listing (Agent Plugins 1.0.0 with `extensions.com.openai.interface`). The developer
  name must match the identity verified with OpenAI: **Christos Psimadas**. It also holds the five positive
  and three negative review test cases and the release notes: the portal shows them read-only.
- `mcp.json`: one server, `https://sessionzero.codes/mcp/studio`, OAuth with dynamic client registration.
  No headers, client id or secret.
- `assets/icon.png`: the site's brand mark, 256×256 PNG.
- `review/`: original sample maps for the test cases, not in the ZIP. `old-cellar.png` is the map already in
  the reviewer's build, "Review demo". `gatehouse.png` is the one a reviewer attaches, read from `main` on GitHub.

```bash
npm run package:chatgpt-plugin   # checks, then writes dist/session-zero-studio.zip (not committed)
```

The check enforces the documented field limits, HTTPS links, icon size and the guideline bans ("Plugin" or
"MCP" in the name, pricing text, headers, secrets, test credentials). Everything else lives in OpenAI's
portal, not in this folder: the demo video, the reviewer account and its sign-in steps, and the domain-verification token (`OPENAI_APPS_CHALLENGE_TOKEN`, see
`docs/DEPLOYMENT.md`). The annotation justifications for the form are in `docs/studio-tool-review.md`.

A change to anything here needs a new ZIP and a new review. Tool changes are picked up when OpenAI
rescans the server.
