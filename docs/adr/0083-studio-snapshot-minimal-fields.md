# ADR 0083 — Minimize Studio tool results

**Status:** Accepted on 2026-11-28 (implemented; review waived by Raymond)
**Extends:** [ADR 0073](0073-interactive-scene-studio.md). **Change:** `openspec/changes/interactive-ai-scene-studio`, task 7.3. **Requirements:** FR-GM-26, FR-GM-27.

## Context

OpenAI asks apps to omit unnecessary values, including timestamps and internal IDs, from tool results.
This is proactive cleanup under that guidance. The
[response data audit](../studio-tool-review.md#response-data-audit) identified values still sent
by `/mcp/studio`. The room server uses the full schemas for its own storage or HTTP responses.
The owner reports that Studio is enabled in production and may have saved builds, and that the plugin
is unpublished with no active or cached views to support.
[OpenAI app review](https://developers.openai.com/plugins/deploy/app-review.md#review-and-approval-faqs)

| Field | How it is produced and kept | Previous MCP result | Decision |
|---|---|---|---|
| `outcomes[].at` | The write receipt records a time and UUID. Both stores append in write order and retain the last 20. Postgres parses both fields on read. `apps/server/src/http/studioPreparationOutcomes.ts:57`, `apps/server/src/store/postgresRoomStore.ts:301,1408`, `apps/server/src/store/memoryRoomStore.ts:1011` | `studio_snapshot` | Omit the time. The view uses array order for the latest result and reverses it for the history. It displays no time. `apps/web/src/studio/SceneStudio.tsx:25,64` |
| `outcomes[].id` | Same preparation receipt. Each row gets its own UUID, including rows from the same write. The stores append these receipts without ID-based deduplication. | `studio_snapshot` | Keep the UUID. It keys both the latest live-region message and each history row. A new item shifts reversed positions even when trimming keeps the length at 20. Identical visible receipts can occur, so neither position nor the visible fields give stable identity. `apps/web/src/studio/SceneStudio.tsx:64` |
| `intakeOutcomes[].at`, `intakeOutcomes[].id` | Import records the time and SHA-256 of `kind:file_id`. The server already has a separate `StudioIntakeOutcome` schema. Stores replace a matching ID, append and keep the last 20. The same digest also lives in the saved file's `receiptKeys` for retry. `apps/server/src/domain/studioMedia.ts:31`, `apps/server/src/store/studioMedia.ts:5,12`, `apps/server/src/store/postgresRoomStore.ts:1248`, `apps/server/src/store/memoryRoomStore.ts:881` | `studio_snapshot` | Omit both from the result. Keep the existing list signature check. Replace the list when the projected results or locale change. An identical retry keeps the current list in place, and each `studio_open` call still reports its own result. `apps/mcp/src/studio/viewScript.ts:128`, `apps/mcp/src/studio/tools.ts:99` |
| `StudioFile.originalSha256`, `StudioFile.orientation` | Import hashes the original and reads EXIF orientation. Canonical dimensions and ID use the orientation. `studioFile()` exposes both fields, and revision capture saves them in `RevisionScene.source` and `creatures[].art`. `apps/server/src/domain/studioMedia.ts:43,52,57`, `apps/server/src/domain/studioPreparation.ts:14`, `apps/server/src/domain/studioSceneRevision.ts:26,87` | `studio_snapshot.files[]` and `scene.source` in `studio_snapshot`, `studio_inspect_correction`, and `studio_revision_view`. The two model-facing correction reads already omit the hash and still send orientation on source and creature art. `apps/mcp/src/studio/forModel.ts:11` | Omit both from the app file view. Omit orientation from the model-facing file projection too. The app uses canonical dimensions, preview bytes and cache keys. Model reads use canonical scene geometry and the correction crop. `apps/mcp/src/studio/viewScript.ts:50`, `apps/web/src/studio/StudioSceneMap.tsx:26,35`, `apps/mcp/src/buildTools.ts:313` |
| `scene.detection.attempt` | The worker starts and retries a stored attempt. The stores use it with the source hash and detector version to reject stale jobs. The snapshot copies it from the selected live file when detection exists, even when the scene uses a working revision's source. `apps/server/src/domain/studioMedia.ts:66`, `apps/server/src/domain/uploadAnalysis.ts:13`, `apps/server/src/store/gridDetectionStore.ts:22`, `apps/server/src/store/postgresRoomStore.ts:922,949,972`, `apps/server/src/domain/studioPreparation.ts:81` | Only `studio_snapshot`. Inspections, revision views and publication candidate scenes use `studioRevisionScene()`, which sets `detection` to null. `apps/server/src/domain/studioPreparation.ts:34`, `apps/server/src/store/studioAuthoring.ts:415,467`, `apps/server/src/domain/studioPublication.ts:32` | Omit the counter from app results. Keep status, suggestion and error for the grid and detector messages. `apps/web/src/studio/StudioSceneMap.tsx:27,80` |
| `revision.at` | The server stamps revisions and stores the complete revision in authoring entry JSON. History uses the time for sorting and pruning and the view displays it in the history picker. `apps/server/src/store/studioAuthoring.ts:271,285,471`, `apps/server/src/store/postgresRoomStore.ts:201,234`, `apps/web/src/studio/StudioCorrectionWorkspace.tsx:301` | `studio_revision_view.revision.at`. `studio_correction_history.revisions[].at` is the separate history copy. The model-facing `studio_get_revision` already strips the timestamp. `apps/mcp/src/studio/tools.ts:158,166`, `apps/mcp/src/studio/forModel.ts:40` | Omit it from the app's single-revision view only. Comparison and restore use revision IDs and lineage. `apps/web/src/studio/StudioCorrectionWorkspace.tsx:176,317` |

## Decision

Keep the strict, full `StudioPreparationOutcome` for the two stores and HTTP snapshot. Keep the
server's `StudioIntakeOutcome`, `StudioMediaMetadata`, full `StudioFile` and `StudioRevisionHeader`.
The Postgres mapper still parses `Build.studioOutcomes` and `Build.studioIntake` with their existing
schemas and reads null as an empty list. Authoring entries still read and write the existing revision
JSON, with full source and creature art, and keep the fallback for older crops without
`sourceContentHash`. Existing rows load as written. This requires no migration or backfill.
`apps/server/prisma/schema.prisma:30,33`, `apps/server/src/store/postgresRoomStore.ts:201,239,301,312`,
`apps/server/src/domain/studioCrop.ts:38`

Derive app-result schemas from the full shared schemas. The app snapshot has separate outcome
shapes and the app revision view has a reduced header. MCP parses the full room-server response
first, then parses it with the app schema before writing both `structuredContent` and the JSON text.
The app preparation outcome strips extra keys after the strict full schema validates the receipt.
The embedded view validates the app snapshot. Shared React components accept both app and full
website values. The model-facing revision read now sends the same projected result in structured
and text form, as the correction request read already does. `apps/mcp/src/studio/tools.ts`,
`apps/mcp/src/buildTools.ts`, `apps/web/src/studio/embedded.tsx`, `apps/mcp/src/studio/viewScript.ts`

Keep the server snapshot builder in `apps/server/src/domain/studioPreparation.ts`. The owner
and delegated HTTP snapshot routes both use it. The delegated intake route also returns a full
`StudioFile` to MCP, which takes only the ID for `studio_open`. The website API still parses the
full snapshot, inspection and revision. Publication review nests full revision views, constructs
a local `StudioFile` for map previews, and hashes candidate views and file identities into the
review digest. Keep the owner and delegated HTTP contracts and the digest inputs intact.
`apps/server/src/http/studioMedia.ts:72,93,119`, `apps/mcp/src/studio/tools.ts:58`, `apps/web/src/net/api.ts:525,601`,
`packages/shared/src/studioPublication.ts:28`, `apps/web/src/pages/build/StudioPublicationReview.tsx:29`,
`apps/server/src/domain/studioPublication.ts:154`

Keep the full-snapshot `fingerprint` as an opaque render token. Its input already includes the
omitted fields. A retry can thus change the render token without changing the intake list's
projected signature. Keep `correctionHistoryVersion` for history refresh, `canonicalId` and
`previewHash` for image cache keys, and `expiresAt` for the selection timer. Keep file IDs,
inspection versions, revision IDs and operation IDs used in later calls. Media retries still use
`receiptKeys` before download and original hash or receipt key at commit. Drift compares captured
bindings, which use canonical file identity and orientation. Crop verification can read the
captured original hash. Authoring retries still use operation IDs and input digests.
`apps/server/src/domain/studioPreparation.ts:97`, `apps/mcp/src/studio/viewScript.ts:50,118,135`,
`apps/web/src/studio/StudioCorrectionWorkspace.tsx:113,149,239`,
`apps/server/src/domain/studioMedia.ts:31,77`, `apps/server/src/store/studioMedia.ts:27`,
`apps/server/src/domain/studioSceneRevision.ts:43,95`, `apps/server/src/store/studioAuthoring.ts:354,398,455`

The room server still authorizes each build and file read, including private media and correction
crops. App visibility controls tool discovery. Keep the existing owner and grant checks and the
scope of the model crop. Studio drafts stay outside `RoomState`. Shared room commands still go
through decide, append, reduce and broadcast, with viewer filters on room snapshots and events.
`CLAUDE.md:30`, `apps/server/src/http/studioMedia.ts:43,119`,
`apps/server/src/http/studioAuthoring.ts:37`, `apps/server/src/domain/liveRoom.ts:515,713`

## Rollout

One deploy. Build the MCP handlers and embedded renderer in the same MCP image.
The old and new MCP builds each read the full HTTP responses from either room-server build, even
when containers restart separately. Rollback can restore the previous MCP image with the same
database. The owner reports there are no older views to serve during the cutover. Earlier resource
addresses already fetch the current HTML, which helps cached listings that fetch again.
`docker-compose.prod.yml:127,178`, `Dockerfile.mcp:17`, `apps/mcp/src/studio/tools.ts:74`

Changing the HTTP result itself would require compatibility in both directions. A new strict
outcome reader would reject a full row's extra fields. An old reader would reject a reduced row
with missing required fields even if the object allowed extra keys. Optional fields in an
intermediate release would only help readers that already received that release.
`packages/shared/src/studio.ts:14,40`, `apps/mcp/src/studio/tools.ts:70`

## Files to change

| Files | Required change |
|---|---|
| `packages/shared/src/studio.ts`, `packages/shared/src/studioAuthoring.ts` | Add and export the app result schemas alongside the current contracts. The existing barrel already exports both modules. |
| `apps/mcp/src/studio/tools.ts`, `apps/mcp/src/studio/forModel.ts`, `apps/mcp/src/buildTools.ts` | Project validated room-server reads to the app shapes. Drop raw orientation from source and creature art in both model reads and use the same payload for each result copy. |
| `apps/web/src/studio/embedded.tsx` | Validate the app snapshot. The bridge uses its existing inspection and revision handling. |
| `apps/web/src/studio/SceneStudio.tsx`, `StudioSceneMap.tsx`, `StudioCorrectionWorkspace.tsx`, `StudioDiff.tsx`, `StudioSelection.tsx`, `chatSelectionDetails.ts` (same directory) | Use the app-compatible types for rendering, comparison and selection. Keep stable preparation keys. Full website scenes continue to fit these types, including the local publication preview in `StudioPublicationReview.tsx`. |
| Test files below marked add or extend | Cover both result surfaces, the existing rows and actual view behavior. |

## Verification required for implementation

- **Add** `packages/shared/test/studioAppView.test.ts`. Prove full legacy fixtures still parse
  with the HTTP schemas. Check app projections with non-null source, art in `files[]`, non-null
  detection, preparation and intake outcomes, and a revision header. Check exactly which keys
  survive and keep null source/detection cases valid.
- **Extend** `apps/mcp/test/studioIntake.test.ts` (partial import and saved preparation flows),
  `apps/mcp/test/studioAccess.test.ts` (actual scoped correction), and `apps/mcp/test/forModel.test.ts`.
  Check omissions in both MCP result copies, retained cache and selection keys, null detection
  in inspection/revision, dated history, saved crops, and no orientation in model source or
  creature art. Exercise the new MCP against the existing full HTTP shape. Run the existing
  foreign-build, revocation and private-media cases.
- **Run** existing server tests for the 20-receipt bound, expired-descriptor retries, intake deduplication,
  legacy crops and drift, and pinned review and commit.
- **Extend** `apps/web/test/studioPreparation.test.tsx` to use the existing full HTTP fixture and
  its app projection. Check two visibly
  identical preparation outcomes, newest-first order, trimming at 20, stable retained rows,
  and a new latest status element. Keep the camera, detector messages and selection working.
- **Update** `browser/studio-intake.spec.ts` (protected intake and composer) and
  `browser/studio-preparation.spec.ts` (native scene and historical handoff). Check that hashes
  for the original bytes are absent from MCP and verify the bytes through authenticated owner
  media. Check that identical projected intake results keep the same list and a changed outcome
  updates it. Compare the app scene with the projection of the full HTTP scene. Run the built view
  through import, refresh, scoped correction, revision comparison and the website publication handoff.

Use an isolated, migrated Postgres database for existing storage cases. The publication S3 case
also needs `STUDIO_S3_ENDPOINT`. Use `playwright.studio-m2.config.ts` for preparation and
`playwright.studio-m2-legacy.config.ts` for intake with its memory-backed room server and the real
detector. `apps/mcp/README.studio-m2.md`

## Scope exclusions

- Existing Postgres tests cover stored receipts and revisions. The MCP projection adds no storage
  changes, so this implementation adds no Postgres regression test.
- The embedded bridge validates snapshots. The MCP server validates and projects inspection and
  revision results before sending them, so the bridge needs no additional validators.

## Alternatives

Changing all HTTP view schemas would also shrink website payloads. It would need mixed-version
handling and could affect the publication digest. Making persisted outcome fields optional would
weaken validation of existing records. Replacing the preparation UUID needs another stable
per-outcome key or a deliberate UI behavior change. The accepted change targets the MCP review
surface and preserves the existing identity for outcome rows and the latest status.
