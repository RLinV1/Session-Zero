# Studio tools: annotations and response data (FR-GM-26, FR-GM-27)

For the OpenAI plugin directory submission (task 7.3 of `openspec/changes/interactive-ai-scene-studio`).
It covers every tool served at `https://sessionzero.codes/mcp/studio`, which is `createStudioBuildMcpServer`
in `apps/mcp/src/buildTools.ts` (`STUDIO_TOOLS`). The values come from `apps/mcp/src/annotations.ts` and
the tool registrations. `apps/mcp/test/studioAccess.test.ts` pins them, so a change here must change the
test too, and the other way round.

## Rules applied

Checked 2026-11-28 against OpenAI's [Submit plugins](https://developers.openai.com/plugins/deploy/submission.md),
[App review](https://developers.openai.com/plugins/deploy/app-review.md) and
[Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines). Where the pages differ, the
stricter reading is used:

- **Justifications.** Guidelines §6.3 says annotation justifications "are no longer required". App review
  still asks for them. This document provides them.
- **`readOnlyHint`.** Guidelines allow "retrieval, computation, or previews". App review allows only tools
  that "strictly fetch… and do not modify anything", and counts writing logs as a write. We use `true`
  only when the tool saves nothing at all.
- **`destructiveHint`.** Guidelines cover deletion, overwriting and cancellation, and say "being able to
  undo an action does not, by itself, justify `false`". App review adds "even in only select modes,
  through default parameters, or through indirect side effects". We use `true` for any tool that can
  overwrite, replace or clear saved build content in any mode.
- **`openWorldHint`.** Both pages allow `false` for a tool bounded to "a private account or workspace,
  even when externally hosted". Every Studio tool reaches only the builds the owner ticked when
  connecting (the server checks the grant on every call), so all are `false`.
- **Not counted as a tool effect.** On every request the room server updates the connection's
  `lastUsedAt` (at most once per interval) as part of checking the token. This is authentication
  housekeeping, done the same way for every tool, and the privacy notice discloses it ("when it was last
  used"). It is not something any tool does.
- **Product decision, 2026-11-28.** Changing which saved map or encounter the view *shows* is
  view state, like widget state. It edits no draft, and the previous choice can simply be shown
  again. So it is an additive write, not a destructive one.

## Annotation table

ro = `readOnlyHint`, destr = `destructiveHint`, open = `openWorldHint`. Every tool sets all three explicitly.

| Tool | ro | destr | open | Why |
|---|---|---|---|---|
| `list_builds` | true | false | false | Lists the connected builds' ids and names and the owner's display name. Saves nothing. |
| `get_build` | true | false | false | Reads one connected build's files, drafts and limits. Saves nothing. |
| `studio_snapshot` | true | false | false | The view reads saved preparation for display. Saves nothing. |
| `studio_get_media` | true | false | false | The view reads a protected preview image. Saves nothing. |
| `studio_inspect_correction` | true | false | false | Reads the saved scene and its editable objects. Saves nothing. |
| `studio_correction_history` | true | false | false | Reads saved revision headers and requests. Saves nothing. |
| `studio_revision_view` | true | false | false | Reads one saved revision for comparison. Saves nothing. |
| `studio_get_revision` | true | false | false | Reads one saved revision. Saves nothing. |
| `get_map_setup` | true | false | false | Reads a draft map's walls, openings and terrain. Saves nothing. |
| `check_build` | true | false | false | Lists problems in the draft. "It changes nothing and publishes nothing." |
| `view_file` | true | false | false | Renders a small preview of a build file on demand. Nothing is stored. |
| `studio_open` | false | false | false | Imports files the user attached in this chat as new files in the private build (additive) and may choose which saved map is shown (view state). Edits no draft. It downloads only from the AI host's own file servers, only the files the user attached, so it is bounded, not open-world. |
| `studio_bind_file` | false | false | false | Chooses which saved map file the view shows (view state). Edits no draft map or encounter. |
| `studio_set_context` | false | false | false | Chooses which saved map and encounter the view shows (view state). "Does not edit or retarget any draft." |
| `studio_create_correction_request` | false | false | false | Appends a new saved correction request. Replaces nothing. |
| `studio_start_correction` | false | false | false | Appends a saved correction request from the attached selection. Replaces nothing. |
| `studio_get_correction_request` | false | false | false | Reads a request and **marks it as seen by the AI** (shown in the owner's history), so it is not read-only. The mark is additive. |
| `studio_stage_chat_selection` | false | **true** | false | Saves an expiring (30-minute) selection row and **replaces or clears** the previous one. It never changes build content, but the replace/clear makes it destructive under these rules. |
| `studio_submit_correction` | false | **true** | false | Saves a corrected revision and moves the scene's working revision to it, replacing the current scene content. Earlier revisions stay restorable, but that does not make it non-destructive. A stale proposal changes nothing. |
| `studio_restore_revision` | false | **true** | false | Replaces the working revision with a saved earlier one. |
| `save_game_profile` | false | **true** | false | Replaces the build's saved game profile. |
| `save_creatures` | false | **true** | false | Saves creatures by key. Saving a key again **overwrites** it (unless the owner edited it). |
| `save_map` | false | **true** | false | Saves a draft map by key. Saving again **overwrites** its grid proposal and settings (walls are kept). |
| `save_map_setup` | false | **true** | false | Each part sent **replaces** that part (all lines, all terrain). `terrain: []` clears it. |
| `save_encounter` | false | **true** | false | Saves an encounter by key. Saving again **overwrites** its tokens and placement. |

`idempotentHint` (optional) is `true` on the Studio app writes and the correction tools, which take a
retry-safe operation id or set a value outright. It is left unset on the `save_*` draft tools.
`/mcp/build` (the build-pass family, not submitted) shares the same shared-tool annotations. It also has
`upload_file` (additive) and `remove_draft_item` (destructive).

No tool publishes, deletes a build, changes the owner's choices, or reaches the library, rooms or any build
outside the grant. Annotations inform the host and grant nothing: the room server authorizes every call.

## Response data audit

Audited 2026-11-28 for success and error results of every tool above, against App review's FAQ: remove
"unnecessary PII, telemetry/internal identifiers (for example, session, trace, or request IDs; timestamps;
internal account IDs; or logs) and any auth secrets". IDs the model or view passes to a later call stay.

No result carries an email address, IP address, password or token, token hash, session, trace or request
ID, grant ID, account or owner ID (`ownerGmId`), storage or S3 key, file URL (other than the public
`websitePath` page link), or error stack. Unexpected errors return a generic message, and the log
blanks credentials (`apps/mcp/src/errors.ts` `scrubbed`).

| Tool(s) | Field | Category | Decision | Why |
|---|---|---|---|---|
| `get_build`, `save_map`, `save_encounter` | `items[].updatedAt` | timestamp | **Removed** | Only the owner page's concurrency token. AI writes read it from the store. |
| `get_build`, `save_map`, `save_encounter` | `items[].publishedId` | internal ID (library asset) | **Removed** | The boolean `published` stays. |
| `studio_get_correction_request` | `at` | timestamp | **Removed** | Unused by the model. |
| `studio_get_correction_request`, `studio_get_revision` | `scene.binding`, `scene.materializedVersion`, `scene.sourceContentHash`, `scene.creatures[].hash`, and `originalSha256`, `canonicalId`, `previewHash` on `scene.source` and `scene.creatures[].art` | internal digests and content hashes | **Removed** (`apps/mcp/src/studio/forModel.ts`) | The room server's drift detection. Never an input. |
| `studio_get_correction_request`, `studio_get_revision` | `orientation` on the saved scene's source and creature art | raw EXIF orientation | **Removed**, ADR 0083 | The model receives canonical dimensions and scene coordinates. The correction crop is already oriented. `apps/mcp/src/studio/forModel.ts:11`, `apps/server/src/domain/studioCrop.ts:47` |
| `studio_get_revision` | `revision.at` | timestamp | **Removed** | Unused by the model. |
| `studio_correction_history` | `requests[].at` | timestamp | **Removed** | The view doesn't read it. |
| `studio_open` | `bindingVersion` | constant | **Removed** | Unused. |
| `list_builds`, `get_build` | `ownerName` | personal data (the owner's own display name) | **Kept, disclosed** | The model can tell the user whose builds these are, which catches a wrong-account connection. The privacy notice says the AI app receives it. |
| `studio_snapshot` | `ownerName` | personal data (the owner's own display name) | **Kept, disclosed** | The app-only view displays the owner's name. `apps/mcp/src/studio/viewScript.ts:172` |
| `studio_stage_chat_selection` | `expiresAt` | timestamp | Kept | The view's selection-expiry timer. |
| `studio_correction_history` | `revisions[].at` | timestamp | Kept | The view shows each revision's date. |
| `studio_snapshot` | `outcomes[].at`, `intakeOutcomes[].at`, `intakeOutcomes[].id` | timestamps, attachment receipt digest | **Removed**, [ADR 0083](adr/0083-studio-snapshot-minimal-fields.md) | The app shows receipt status in array order. An identical intake retry keeps the list in place when its projected results are the same. The intake digest still supports deduplication in storage. `apps/mcp/src/studio/viewScript.ts:128`, `apps/server/src/store/postgresRoomStore.ts:1248` |
| `studio_snapshot` | `outcomes[].id` | preparation outcome UUID | Kept | Stable React key for the latest live-region message and each row in the bounded, reversed history. `apps/web/src/studio/SceneStudio.tsx:64` |
| `studio_snapshot`, `studio_inspect_correction`, `studio_revision_view` | `scene.source.originalSha256`, `scene.source.orientation`, and the same fields in `studio_snapshot.files[]` | content hash, raw EXIF orientation | **Removed**, ADR 0083 | The view uses canonical dimensions and preview bytes. Stored revisions and the room-server HTTP shapes retain the full fields. `apps/server/src/domain/studioPreparation.ts:14,34,97`, `apps/web/src/studio/StudioSceneMap.tsx:35` |
| `studio_snapshot` | `scene.detection.attempt` | internal retry counter | **Removed**, ADR 0083 | The app renders status, suggestion and error. Inspections and revision views already send null detection. `apps/server/src/domain/studioPreparation.ts:34,84`, `apps/web/src/studio/StudioSceneMap.tsx:27,80` |
| `studio_revision_view` | `revision.at` | timestamp | **Removed**, ADR 0083 | The view dates revisions from correction history. The stored time also orders and prunes revisions. `apps/web/src/studio/StudioCorrectionWorkspace.tsx:301`, `apps/server/src/store/studioAuthoring.ts:271,471` |
| `studio_snapshot` | `canonicalId` and `previewHash` in `files[]` and `scene.source`, `fingerprint`, `correctionHistoryVersion` | content hashes, version tokens | Kept | The app's image cache keys and refresh triggers. `apps/mcp/src/studio/viewScript.ts:50,118`, `apps/web/src/studio/StudioCorrectionWorkspace.tsx:149` |
| Studio tools | `buildId`, `fileId`, `mapKey`, `encounterKey`, `revisionId`, `requestId`, `selectionId`, `inspectedVersion`, `workingRevisionId`, `currentRevisionId`, object IDs | resource IDs and version tokens | Kept | Inputs to later calls. |
| Studio app tools, errors | `_meta["sessionzero/error"]` `{status, code}` | error code | Kept | `_meta` is for the view, not the model's context. Drives sign-in and retry. |
| Studio app tools, 401 errors | `_meta["mcp/www_authenticate"]` (public metadata URL, `error="invalid_token"`) | auth challenge, not a secret | Kept | Triggers the host's re-link. |
| Build-family tools, errors | the room server's error text, "Saved before it ended: keys", "Wait N seconds" | user-facing message | Kept | Catalog text from the server, and the model's own keys. |
