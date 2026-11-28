# ADR 0083: Studio view results without unused timestamps and hashes

**Status:** Proposed. Raymond (Real-Time Architecture owner) waived the review on 2026-11-28. Not implemented yet.
**Amends:** the Studio view schemas of ADR 0073 (`packages/shared/src/studio.ts`, `packages/shared/src/studioAuthoring.ts`).
**Change:** `openspec/changes/interactive-ai-scene-studio`, task 7.3. **Requirements:** FR-GM-26, FR-GM-27.

## Context

OpenAI's directory review asks tool results to leave out data the request doesn't need, and names
"timestamps" and "internal identifiers" ([App review](https://developers.openai.com/plugins/deploy/app-review.md),
FAQ on tool responses). The 2026-11-28 audit ([`docs/studio-tool-review.md`](../studio-tool-review.md))
removed every such field it could without a schema change. The fields below remain, because shared
schemas require them. All of them are in **app-only** results: the Studio view calls the tool, and the
model is not meant to read it. The view doesn't use any of them.

| Schema (`packages/shared`) | Field | What it is | Where it is sent |
|---|---|---|---|
| `StudioPreparationOutcome` (`studio.ts`, strict) | `at` | when the AI's save ran | `studio_snapshot.outcomes[]` |
| `StudioPreparationOutcome` | `id` | random UUID; the view uses it only as a React key | `studio_snapshot.outcomes[]` |
| `StudioSnapshot.intakeOutcomes[]` | `at` | when an attachment was imported | `studio_snapshot` |
| `StudioSnapshot.intakeOutcomes[]` | `id` | SHA-256 of the kind and the host's `file_id` | `studio_snapshot` |
| `StudioFile` | `originalSha256` | SHA-256 of the original upload | `studio_snapshot.files[]`, `scene.source` in snapshot, inspection, revision view |
| `StudioFile` | `orientation` | EXIF orientation at import | same |
| `StudioScene.detection` | `attempt` | grid-detection retry counter | same scenes |
| `StudioRevisionHeader` in `StudioRevisionView` | `at` | revision save time (the history copy, which the view does show, stays) | `studio_revision_view.revision` |

Kept on purpose: `StudioFile.canonicalId` and `previewHash` are the view's image cache keys,
`fingerprint` and `correctionHistoryVersion` drive refreshes, `StudioChatSelectionReference.expiresAt`
runs the selection timer, and `StudioCorrectionHistory.revisions[].at` is the date the history list shows.

## Decision (proposed)

1. **Separate what is stored from what is sent.** `StudioFile` is also stored inside saved revisions
   (`RevisionScene.source`, `creatures[].art`), and the server uses its hashes to detect drift. The
   stored shape doesn't change. A new outbound `StudioFileView = StudioFile.omit({ originalSha256,
   orientation })` is used by `StudioScene.source` and `StudioSnapshot.files`. `studioFile()` and the
   scene builders in `apps/server/src/store/studioPreparation.ts` project to it.
2. **Outcomes without time or random ids.** `StudioPreparationOutcome` and `intakeOutcomes[]` drop
   `at` and `id` from the outbound schema. The server keeps them in its own outcome records for
   ordering and trimming. The view keys rows by position, since the list is short, ordered and replaced
   whole.
3. **Detection without the counter.** `StudioScene.detection` drops `attempt`. The worker keeps its
   own copy.
4. **Revision view header without `at`.** `StudioRevisionView.revision` becomes
   `StudioRevisionHeader.omit({ at })`. `StudioCorrectionHistory` keeps `at`.
5. **Rollout in two steps,** because an open view in a chat parses what the server sends, and
   `StudioPreparationOutcome` is a strict object:
   - Release A: mark each field `.optional()` in the shared schemas, so current views accept both shapes.
     Change nothing that is sent.
   - Release B: stop sending them, and remove them from the outbound schemas.

   The MCP server already serves the current view at any earlier view address (`studio/tools.ts`), so
   step B can follow once release A is deployed.

## Where it must change together

- `apps/server/src/store/studioPreparation.ts`: builds and parses `StudioSnapshot`.
- `apps/mcp/src/studio/tools.ts`: `studio_snapshot` parses `StudioSnapshot`, and `studio_inspect_correction`
  and `studio_revision_view` parse `StudioInspection` and `StudioRevisionView`.
- `apps/web/src/studio/embedded.tsx` and `apps/mcp/src/studio/viewScript.ts`: the view parses the
  snapshot, and `apps/web/src/studio/SceneStudio.tsx` keys outcomes by `id`.
- Tests: `packages/shared/test` (schema), `apps/server/test/studioPreparation.test.ts`,
  `apps/mcp/test/studioIntake.test.ts`, `apps/web/test/studioPreparation.test.tsx`.

## Consequences

- App-only Studio results carry no timestamps or content hashes beyond the view's cache keys and
  timers.
- The stored revision format and the owner website's routes are unchanged.
- Cost: one more outbound schema (`StudioFileView`) and a two-release rollout.
- Until then, these fields stay in app-only results, and `docs/studio-tool-review.md` lists them as
  proposed for removal.

## Alternatives considered

- **Blank the values in `apps/mcp` after parsing.** Rejected: the view re-parses the snapshot, and
  strict or required fields would fail.
- **Remove the fields from `StudioFile` itself.** Rejected: saved revisions and drift detection read them.
