/**
 * Studio results as the AI model reads them (FR-GM-26): only what the request and the next call need.
 * Directory review asks tool results to leave out internal identifiers and timestamps. These are
 * the room server's own digests and content hashes, which the model never sends back, and edit times
 * it never uses. IDs a later call takes (revision, request, object and file ids) stay.
 */

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** File metadata the model can omit because it reads canonical dimensions and oriented crops. */
const OMITTED_FILE_FIELDS = ["originalSha256", "canonicalId", "previewHash", "orientation"] as const;
/** A saved scene's digests: how the room server detects drift, never an input. */
const SCENE_DIGESTS = ["binding", "materializedVersion", "sourceContentHash"] as const;

const omit = (value: Json, keys: readonly string[]) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
const file = (value: unknown) => (isObject(value) ? omit(value, OMITTED_FILE_FIELDS) : value);

/** A saved scene revision without its digests and hashes. Its map, grid, encounter, creatures and object ids stay. */
export function sceneForModel(scene: unknown): unknown {
  if (!isObject(scene)) return scene;
  const kept = omit(scene, SCENE_DIGESTS);
  if ("source" in kept) kept.source = file(kept.source);
  if (Array.isArray(kept.creatures)) {
    kept.creatures = kept.creatures.map((creature) => {
      if (!isObject(creature)) return creature;
      const { hash: _hash, ...rest } = creature;
      return "art" in rest ? { ...rest, art: file(rest.art) } : rest;
    });
  }
  return kept;
}

/** A saved correction request, as studio_get_correction_request reads it: no save time, and its scene trimmed. */
export function correctionRequestForModel(request: Json): Json {
  const { at: _at, ...rest } = request;
  return "scene" in rest ? { ...rest, scene: sceneForModel(rest.scene) } : rest;
}

/** One saved revision, as studio_get_revision reads it: no save time, and its scene trimmed. */
export function revisionForModel(read: Json): Json {
  if (!isObject(read.revision)) return read;
  const { at: _at, ...revision } = read.revision;
  return { ...read, revision: "scene" in revision ? { ...revision, scene: sceneForModel(revision.scene) } : revision };
}
