/**
 * Tool annotations, stated in full on every tool (FR-GM-26). OpenAI's directory review imports these
 * from tools/list and reads them strictly: read-only only when nothing at all is saved; destructive
 * for anything that overwrites, replaces, clears or cancels saved data, even when it can be undone;
 * open-world only for public or open-ended targets. They inform the host's confirmations and grant
 * nothing: the room server authorizes every call. docs/studio-tool-review.md justifies each tool.
 */
export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  openWorldHint: boolean;
  idempotentHint?: boolean;
}

/** Reads one connected build and saves nothing. */
export const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const satisfies ToolAnnotations;
/** Saves something new, or changes only which saved item the view shows; replaces no saved content. */
export const ADDITIVE_WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const satisfies ToolAnnotations;
/** Can overwrite, replace or clear saved content in the build. */
export const REPLACING_WRITE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const satisfies ToolAnnotations;
