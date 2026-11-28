import { describe, expect, it } from "vitest";
import { correctionRequestForModel, revisionForModel, sceneForModel } from "../src/studio/forModel";

/** Studio results trimmed to what the model needs (FR-GM-26). Synthetic values only. */
describe("Studio results for the model (FR-GM-26)", () => {
  const file = (id: string) => ({ id, kind: "token", name: "Goblin", width: 10, height: 10, originalSha256: "a".repeat(64), canonicalId: "b".repeat(64), previewHash: "c".repeat(64), orientation: 6, privacy: "private" });
  const scene = {
    source: { ...file("map-1"), kind: "map" }, sourceContentHash: "d".repeat(64), binding: "e".repeat(64), materializedVersion: "f".repeat(64),
    sourceBoard: null, map: { name: "Chapel" }, grid: { cellSize: 50 }, encounter: null,
    creatures: [{ key: "goblin", hash: "1".repeat(64), data: { name: "Goblin" }, art: file("art-1") }, { key: "bat", hash: "2".repeat(64), data: { name: "Bat" }, art: null }],
    ids: { lines: ["l1"], openings: [], marks: [], placements: ["p1"] },
  };

  it("drops a scene's digests, file hashes and raw orientation, and keeps its content and object ids", () => {
    const trimmed = sceneForModel(scene);
    expect(JSON.stringify(trimmed)).not.toMatch(/[0-9a-f]{64}/);
    expect(trimmed).toHaveProperty("source", { id: "map-1", kind: "map", name: "Goblin", width: 10, height: 10, privacy: "private" });
    expect(trimmed).toMatchObject({ map: { name: "Chapel" }, grid: { cellSize: 50 }, ids: scene.ids });
    expect(trimmed).toHaveProperty("creatures", [
      { key: "goblin", data: { name: "Goblin" }, art: { id: "art-1", kind: "token", name: "Goblin", width: 10, height: 10, privacy: "private" } },
      { key: "bat", data: { name: "Bat" }, art: null },
    ]);
  });

  it("drops the save time from a request and a revision, and trims their scenes", () => {
    const request = correctionRequestForModel({ requestId: "r1", instruction: "Fix the door", at: "2026-11-28T00:00:00.000Z", scene });
    expect(request).not.toHaveProperty("at");
    expect(request).toMatchObject({ requestId: "r1", instruction: "Fix the door" });
    expect(request.scene).toEqual(sceneForModel(scene));
    const revision = revisionForModel({ target: { mapKey: "chapel" }, revision: { id: "v1", actor: "studio", at: "2026-11-28T00:00:00.000Z", scene } });
    expect(revision.revision).not.toHaveProperty("at");
    expect(revision.revision).toMatchObject({ id: "v1", actor: "studio" });
    expect(revision).toHaveProperty("revision.scene", sceneForModel(scene));
  });
});
