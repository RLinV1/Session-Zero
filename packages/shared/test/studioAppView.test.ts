import { describe, expect, it } from "vitest";
import { StudioAppInspection, StudioAppRevisionView, StudioInspection, StudioRevisionView } from "../src/studioAuthoring";
import { EMPTY_STUDIO_CONTEXT, StudioAppSnapshot, StudioSnapshot } from "../src/studio";

const buildId = "11111111-1111-4111-8111-111111111111";
const fileId = "22222222-2222-4222-8222-222222222222";
const artId = "33333333-3333-4333-8333-333333333333";
const outcomeId = "44444444-4444-4444-8444-444444444444";
const revisionId = "55555555-5555-4555-8555-555555555555";
const at = "2026-11-28T00:00:00Z";

const appSource = { id: fileId, kind: "map", name: "Chapel.png", width: 600, height: 400, sizeBytes: 1024, privacy: "private", canonicalId: "map-key", previewHash: "map-preview" };
const appArt = { ...appSource, id: artId, kind: "token", name: "Guard.png", canonicalId: "token-key", previewHash: "token-preview" };
const source = { ...appSource, originalSha256: "a".repeat(64), orientation: 6 };
const art = { ...appArt, originalSha256: "b".repeat(64), orientation: 1 };
const detection = { status: "suggested", suggestion: { cellSize: 50, offsetX: 10, offsetY: 5 }, error: null };
const commonScene = {
  mapName: "Chapel", encounterName: null, grid: null, gridStatus: "none", gridBy: null,
  walls: [], terrain: [], terrainState: "empty", marks: [], tokens: [], issues: [],
};
const outcome = { id: outcomeId, operation: "map", targetKey: "chapel", status: "saved", code: "saved" };
const intake = { kind: "map", name: source.name, status: "saved", fileId };
const commonSnapshot = {
  version: 2, buildId, buildName: "Test build", ownerName: "Test GM", sourceFileId: fileId,
  context: { ...EMPTY_STUDIO_CONTEXT, sourceFileId: fileId }, maps: [], encounters: [],
  allowed: { grids: true, walls: false, terrain: true }, workingRevisionId: revisionId,
  workingBindingChanged: true, correctionHistoryVersion: outcomeId, correctionsAllowed: true,
  fingerprint: "render-key", refreshIntervalMs: 5000, websitePath: `/builds/${buildId}`,
};
const target = { mapKey: "chapel", encounterKey: null };
const commonInspection = { target, inspectedVersion: "inspection-key", workingRevisionId: revisionId, drifted: false, objects: [] };
const commonRevision = { id: revisionId, parentId: outcomeId, restoredFrom: outcomeId, requestId: outcomeId, actor: "studio" };

describe("Studio app result contracts (FR-GM-26)", () => {
  it("parses the full HTTP snapshot and keeps exactly the app keys", () => {
    const full = {
      ...commonSnapshot, files: [source, art], scene: { ...commonScene, source, detection: { ...detection, attempt: 2 } },
      outcomes: [{ ...outcome, at }], intakeOutcomes: [{ ...intake, id: "receipt-key", at }],
    };
    expect(StudioSnapshot.parse(full)).toStrictEqual(full);
    const expected = {
      ...commonSnapshot, files: [appSource, appArt], scene: { ...commonScene, source: appSource, detection },
      outcomes: [outcome], intakeOutcomes: [intake],
    };
    expect(StudioAppSnapshot.parse(full)).toStrictEqual(expected);
    expect(StudioAppSnapshot.parse(expected)).toStrictEqual(expected);
    expect(StudioSnapshot.safeParse(expected).success).toBe(false);
  });

  it("parses full HTTP inspections and revisions and keeps exactly the app keys", () => {
    const scene = { ...commonScene, source, detection: null };
    const appScene = { ...scene, source: appSource };
    const inspection = { ...commonInspection, scene };
    const revision = { target, scene, objects: [], revision: { ...commonRevision, at } };
    expect(StudioInspection.parse(inspection)).toStrictEqual(inspection);
    expect(StudioRevisionView.parse(revision)).toStrictEqual(revision);
    expect(StudioAppInspection.parse(inspection)).toStrictEqual({ ...inspection, scene: appScene });
    expect(StudioAppRevisionView.parse(revision)).toStrictEqual({ ...revision, scene: appScene, revision: commonRevision });
  });

  it("accepts null source and detection in app snapshots, inspections and revisions", () => {
    const scene = { ...commonScene, source: null, detection: null };
    const snapshot = { ...commonSnapshot, sourceFileId: null, context: EMPTY_STUDIO_CONTEXT, scene, files: [], outcomes: [], intakeOutcomes: [] };
    const inspection = { ...commonInspection, scene };
    const revision = { target, scene, objects: [], revision: commonRevision };
    expect(StudioAppSnapshot.parse(snapshot)).toStrictEqual(snapshot);
    expect(StudioAppInspection.parse(inspection)).toStrictEqual(inspection);
    expect(StudioAppRevisionView.parse(revision)).toStrictEqual(revision);
  });
});
