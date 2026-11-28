import { StudioPublishReview, StudioPublicationReceipt, type StudioCandidate, type StudioPublishReviewInput, type StudioPublishCommitInput } from "@vtt/shared";
import type { StudioOwnerIds } from "@vtt/shared";
import { FeedbackReceipt, type FeedbackReport } from "@vtt/shared";
import { z } from "zod";
import {
  StudioSnapshot, StudioCorrectionHistory, StudioCorrectionReceipt, StudioInspection, StudioRevisionView,
  type StudioContext, type StudioCorrectionInput, type StudioRestoreInput,
  PreparationSaved, UvttPreparation, UvttIssue, type UvttDraftEdit,
  GM_TOKEN_HEADER,
  type BuildChoices,
  type BuildDetail,
  type BuildFileView,
  type BuildItemView,
  type BuildPublished,
  type BuildSummary,
  type DraftMapSetup,
  type DraftProposedGrid,
  type PublishedBuildItem,
  CheckpointPreviewResponse,
  HistoryResponse,
  ReplayPointsResponse,
  ReplayResponse,
  type AssetKind,
  type CreateAnimationRequest,
  type BulkDeleteCreaturesRequest,
  type BulkDeleteCreaturesResponse,
  type BulkUpdateCreaturesRequest,
  type CreateCreatureRequest,
  type MoveToFolderRequest,
  type MoveToFolderResponse,
  type DiceLookView,
  RoomDefaults,
  type DiceLooksResponse,
  type DieName,
  type EncounterEditSession,
  type EncounterPreview,
  type LibraryMapBoard,
  type LibraryPreparation,
  SaveMapToLibraryResult,
  type SaveMapToLibraryRequest,
  type SaveLibraryPreparation,
  type LibraryUvttImportResponse,
  type EncounterSummary,
  type GridSpec,
  GridDetectionStatus,
  DetectedWallsResponse,
  WallDetectionStatus,
  WallDetectionAvailability,
  type WallDetectionRequest,
  type InviteSeatResponse,
  type GmRoomSummary,
  type GuestRoomStatus,
  type LegacySummary,
  type LibraryAsset,
  type LibraryAnimation,
  type LibraryCreature,
  type LibraryUsageResponse,
  type MeResponse,
  type MyRoomsResponse,
  type RoomPreview,
  type SaveEncounterEditRequest,
  type SaveEncounterRequest,
  type SeatResponse,
  type SignInRequest,
  type SignUpRequest,
  type SignUpResponse,
  type VerifyEmailRequest,
  type ResendVerificationRequest,
  type ForgotPasswordRequest,
  type ResetPasswordRequest,
  type StartEncounterEditRequest,
  type StartEncounterEditResponse,
  type UpdateAnimationRequest,
  type UpdateCreatureRequest,
} from "@vtt/shared";
import { getLocale, t } from "../i18n/locale";
import type {
  CreateRoomRequest,
  CreateRoomResponse,
  InviteResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  UploadResponse,
} from "@vtt/shared";

/**
 * A refused request, with what the server said about it: which field was wrong, a machine code
 * (`already_member`), why a seat ended (`left`), or how long to wait after a 429.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail: { field?: string; code?: string; reason?: string; retryAfterSec?: number } = {},
  ) {
    super(message);
  }
}

const ConsentResponse = z.object({
  client: z.object({ name: z.string(), redirectHost: z.string(), verified: z.boolean() }),
  builds: z.array(z.object({ id: z.string(), name: z.string() })),
});

/** What the consent page shows (ADR 0073, design D7). The client's name is its own claim; its redirect host is where the answer goes. */
export interface StudioConsentRequest {
  client: { name: string; redirectHost: string; verified: boolean };
  builds: { id: string; name: string }[];
}

export type StudioConsentCheck =
  | { ok: true; request: StudioConsentRequest }
  /**
   * `redirectTo` is set when the error should go back to the AI app rather than stay on the page.
   * `reason` is the OAuth error it carries; for `invalid_target`, `studioAddress` is the address to connect instead.
   */
  | { ok: false; status: number; error: string; redirectTo: string | null; reason: string | null; studioAddress: string | null };

/** One live AI app connection that includes a build, as the build page lists it. */
export interface StudioGrantView {
  id: string;
  clientName: string;
  redirectHost: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  builds: { id: string; name: string }[];
}

/**
 * Called when a request that needs the account gets 401: the session ended (signed out
 * elsewhere, expired, password changed). The account module registers it, so the app can go
 * to sign-in without every caller knowing how.
 */
let onSignedOut: () => void = () => {};
export function whenSignedOut(handler: () => void) {
  onSignedOut = handler;
}

/**
 * Every API request says which language its messages should come back in, the viewer's choice
 * rather than the browser's (localization; ADR 0054). A caller's own header wins.
 */
function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("accept-language")) headers.set("accept-language", getLocale());
  return fetch(url, { ...init, headers });
}

async function errorFrom(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as Record<string, unknown>;
    const issues = UvttIssue.array().min(1).max(20).safeParse(body.issues);
    const message = issues.success
      ? issues.data.map((issue) => `${issue.path}: ${issue.message}`).join("\n")
      : typeof body.error === "string" ? body.error : t("api.requestFailed", { status: res.status });
    return new ApiError(message, res.status, {
      field: typeof body.field === "string" ? body.field : undefined,
      code: typeof body.code === "string" ? body.code : undefined,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      retryAfterSec: typeof body.retryAfterSec === "number" ? body.retryAfterSec : undefined,
    });
  } catch {
    return new ApiError(t("api.requestFailed", { status: res.status }), res.status);
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await apiFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as T;
}

/**
 * A request made as the signed-in account. The session cookie is HttpOnly and same-origin, so
 * `fetch` sends it by itself; nothing here ever sees it (ADR 0017 I1). A 401 means the session
 * ended, which the account module turns into "go and sign in".
 */
async function accountRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(url, init);
  if (res.status === 401) onSignedOut();
  if (!res.ok) throw await errorFrom(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const buildUrl = (id: string) => `/api/builds/${encodeURIComponent(id)}`;
const studioMapUrl = (id: string, key: string) => `${buildUrl(id)}/studio/authoring/maps/${encodeURIComponent(key)}`;

const jsonBody = (body: unknown, ownerToken?: string): RequestInit => ({
  headers: { "content-type": "application/json", ...(ownerToken ? { "X-Studio-Authoring-Version": ownerToken } : {}) },
  body: JSON.stringify(body),
});

/**
 * A request made with this browser's legacy GM device token (ADR 0017 O2), only to find out what
 * it owns and to move that into the account. Never retried and never re-registered: a token the
 * server doesn't know is forgotten by the caller (gm-identity-recovery).
 */
async function legacyRequest<T>(gmToken: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), [GM_TOKEN_HEADER]: gmToken },
  });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as T;
}

/** A room request authorized by this browser's guest credential for that room. */
async function roomRequest<T>(roomId: string, token: string, method: "GET" | "POST"): Promise<T> {
  const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/invite`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw await errorFrom(res);
  return (await res.json()) as T;
}

export const api = {
  preparation: {
    async save(roomId: string, token: string, command: import("@vtt/shared").PreparationRequest) {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/preparation`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command),
      });
      if (!res.ok) throw await errorFrom(res);
      return PreparationSaved.parse(await res.json());
    },
  },
  uvtt: {
    async prepare(roomId: string, token: string, file: File, options?: { saveToLibrary?: boolean; sceneId?: string }) {
      const body = new FormData(); body.append("file", file);
      const query = new URLSearchParams({ ...(options?.saveToLibrary && { saveToLibrary: "1" }), ...(options?.sceneId && { sceneId: options.sceneId }) }).toString();
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/uvtt/imports${query ? `?${query}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body });
      if (!res.ok) throw await errorFrom(res);
      return UvttPreparation.parse(await res.json());
    },
    async revise(roomId: string, token: string, id: string, edit: UvttDraftEdit) {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/uvtt/imports/${encodeURIComponent(id)}`, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(edit) });
      if (!res.ok) throw await errorFrom(res);
      return UvttPreparation.parse(await res.json());
    },
    async discard(roomId: string, token: string, id: string) {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/uvtt/imports/${encodeURIComponent(id)}`, { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
      if (!res.ok && res.status !== 404) throw await errorFrom(res);
    },
  },
  /**
   * Save to library (ADR 0070): the server reads this room's map, grid, walls, fog and terrain and
   * writes them to the library map it came from, or to a new copy it then links the room to.
   */
  async saveMapToLibrary(roomId: string, token: string, request: SaveMapToLibraryRequest = {}) {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/map/library`, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(request),
    });
    if (res.status === 401) onSignedOut();
    if (!res.ok) throw await errorFrom(res);
    return SaveMapToLibraryResult.parse(await res.json());
  },
  async history(roomId: string, token: string, player: string, before?: number, signal?: AbortSignal) {
    const query = new URLSearchParams({ player });
    if (before !== undefined) query.set("before", String(before));
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/history?${query}`, {
      headers: { authorization: `Bearer ${token}` }, signal,
    });
    if (!res.ok) throw await errorFrom(res);
    return HistoryResponse.parse(await res.json());
  },

  /** A checkpoint's saved board, for the GM to look at before restoring it (FR-REC-02, ADR 0036). */
  async checkpointPreview(roomId: string, token: string, checkpointId: string, signal?: AbortSignal) {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/checkpoints/${encodeURIComponent(checkpointId)}/preview`, {
      headers: { authorization: `Bearer ${token}` }, signal,
    });
    if (!res.ok) throw await errorFrom(res);
    return CheckpointPreviewResponse.parse(await res.json());
  },

  /** Where this participant can start a replay of the room (FR-PL-07, ADR 0025). */
  async replayPoints(roomId: string, token: string, signal?: AbortSignal) {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/replay`, {
      headers: { authorization: `Bearer ${token}` }, signal,
    });
    if (!res.ok) throw await errorFrom(res);
    return ReplayPointsResponse.parse(await res.json()).points;
  },

  /** The room's history from one replay point, filtered for this participant by the server (FR-PL-07). */
  async replay(roomId: string, token: string, pointId: string, signal?: AbortSignal) {
    const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/replay/${encodeURIComponent(pointId)}`, {
      headers: { authorization: `Bearer ${token}` }, signal,
    });
    if (!res.ok) throw await errorFrom(res);
    return ReplayResponse.parse(await res.json());
  },

  /** The room's current invite code (FR-GM-20). GM only; the server answers 403 otherwise. */
  getInvite: (roomId: string, token: string) => roomRequest<InviteResponse>(roomId, token, "GET"),

  /** Replaces the invite code; the old link stops working at once (FR-GM-20). */
  resetInvite: (roomId: string, token: string) => roomRequest<InviteResponse>(roomId, token, "POST"),

  /** Hosting needs an account (FR-GM-01): the session cookie makes the caller the room's owner and GM. */
  createRoom: (req: CreateRoomRequest) =>
    accountRequest<CreateRoomResponse>("/api/rooms", { method: "POST", ...jsonBody(req) }),

  /**
   * A guest room, started with no account (guest-gm-hosting): this browser's GM token says who is
   * asking. A 429's wait comes from the Retry-After header when the body doesn't carry it.
   */
  async createGuestRoom(gmToken: string, req: CreateRoomRequest): Promise<CreateRoomResponse> {
    const res = await apiFetch("/api/rooms", {
      method: "POST",
      headers: { "content-type": "application/json", [GM_TOKEN_HEADER]: gmToken },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      const err = await errorFrom(res);
      const wait = Number(res.headers.get("retry-after"));
      throw err.detail.retryAfterSec === undefined && wait > 0 ? new ApiError(err.message, err.status, { ...err.detail, retryAfterSec: wait }) : err;
    }
    return (await res.json()) as CreateRoomResponse;
  },

  /**
   * Joining needs no account. When signed in, the seat is also kept on the account; a 409 with
   * `code: "already_member"` means the account already has a seat here, to resume instead.
   */
  joinRoom: (inviteCode: string, req: JoinRoomRequest) =>
    postJson<JoinRoomResponse>(`/api/invites/${encodeURIComponent(inviteCode)}/join`, req),

  async upload(file: File, token: string, mapSize?: { width: number; height: number }): Promise<UploadResponse> {
    const form = new FormData();
    form.append("file", file);
    if (mapSize) {
      form.append("purpose", "map");
      form.append("width", String(mapSize.width));
      form.append("height", String(mapSize.height));
    }
    const res = await apiFetch("/api/uploads", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    if (!res.ok) throw await errorFrom(res);
    return (await res.json()) as UploadResponse;
  },

  /** Wall detection for the room's map, as its GM (FR-GM-11, ADR 0029). */
  walls: {
    /**
     * Queues an analysis of the room's current map. With `sample`, a point on a wall the GM
     * clicked, the worker looks for walls of that colour, within `tolerance` Lab units of it
     * (wall-editing); `strictness` and `minLength` filter what it finds.
     */
    async detect(roomId: string, token: string, request: WallDetectionRequest = {}): Promise<WallDetectionStatus> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/wall-detection`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!res.ok) throw await errorFrom(res);
      return WallDetectionStatus.parse(await res.json());
    },
    /** Whether this server can detect walls now (map-editor D4); with a room, for that room's current map. */
    async availability(roomId?: string, token?: string, signal?: AbortSignal): Promise<WallDetectionAvailability> {
      const res = await apiFetch(`/api/wall-detection/availability${roomId ? `?room=${encodeURIComponent(roomId)}` : ""}`, {
        signal, cache: "no-store", headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw await errorFrom(res);
      return WallDetectionAvailability.parse(await res.json());
    },
    /** The latest analysis of this map, or null when the room never analyzed it. */
    async status(roomId: string, token: string, mapUrl: string, signal?: AbortSignal): Promise<WallDetectionStatus | null> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/wall-detection?map=${encodeURIComponent(mapUrl)}`, {
        headers: { authorization: `Bearer ${token}` }, signal, cache: "no-store",
      });
      if (res.status === 404) return null;
      if (!res.ok) throw await errorFrom(res);
      return WallDetectionStatus.parse(await res.json());
    },
    /** The detected segments of a finished analysis, for erasing false ones before applying. */
    async detected(roomId: string, token: string, mapUrl: string, signal?: AbortSignal): Promise<DetectedWallsResponse> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/wall-detection/walls?map=${encodeURIComponent(mapUrl)}`, {
        signal, cache: "no-store", headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw await errorFrom(res);
      return DetectedWallsResponse.parse(await res.json());
    },
    /** The rendered preview, fetched with the GM's credential (an <img> can't send it). */
    async preview(roomId: string, token: string, mapUrl: string, signal?: AbortSignal): Promise<Blob> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/wall-detection/preview?map=${encodeURIComponent(mapUrl)}`, {
        headers: { authorization: `Bearer ${token}` }, signal, cache: "no-store",
      });
      if (!res.ok) throw await errorFrom(res);
      return res.blob();
    },
  },

  detection: {
    async room(roomId: string, token: string, mapUrl: string, signal?: AbortSignal) {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/grid-detection`, {
        headers: { authorization: `Bearer ${token}`, "x-expected-map-url": mapUrl }, signal,
      });
      if (res.status === 404) return null;
      if (!res.ok) throw await errorFrom(res);
      return GridDetectionStatus.parse(await res.json());
    },
    async retryRoom(roomId: string, token: string, mapUrl: string) {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/grid-detection/retry`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "x-expected-map-url": mapUrl },
      });
      if (!res.ok) throw await errorFrom(res);
      return GridDetectionStatus.parse(await res.json());
    },
    /** A library map's analysis, as the signed-in account that owns it (ADR 0017). */
    async library(id: string, signal?: AbortSignal) {
      const res = await apiFetch(`/api/library/${encodeURIComponent(id)}/grid-detection`, { signal, cache: "no-store" });
      if (res.status === 401) onSignedOut();
      if (res.status === 404) return null;
      if (!res.ok) throw await errorFrom(res);
      return GridDetectionStatus.parse(await res.json());
    },
    retryLibrary: (id: string) =>
      accountRequest<unknown>(`/api/library/${encodeURIComponent(id)}/grid-detection/retry`, { method: "POST" })
        .then((raw) => GridDetectionStatus.parse(raw)),
  },

  /** Accounts (FR-GM-01, ADR 0017). Errors carry the field to show them beside. */
  admin: {
    isAdmin: async () => (await apiFetch("/api/admin/me")).status === 204,
  },

  auth: {
    async me(): Promise<MeResponse> {
      const res = await apiFetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) throw await errorFrom(res);
      return (await res.json()) as MeResponse;
    },
    signUp: (req: SignUpRequest) => postJson<MeResponse | SignUpResponse>("/api/auth/signup", req),
    verifyEmail: (req: VerifyEmailRequest) => postJson<unknown>("/api/auth/verify", req),
    resendVerification: (req: ResendVerificationRequest) =>
      accountRequest<void>("/api/auth/verify/resend", { method: "POST", ...jsonBody(req) }),
    forgotPassword: (req: ForgotPasswordRequest) =>
      accountRequest<void>("/api/auth/password/forgot", { method: "POST", ...jsonBody(req) }),
    resetPassword: (req: ResetPasswordRequest) => postJson<MeResponse>("/api/auth/password/reset", req),
    signIn: (req: SignInRequest) => postJson<MeResponse>("/api/auth/signin", req),
    async signOut(): Promise<void> {
      await apiFetch("/api/auth/signout", { method: "POST" });
    },
    changePassword: (currentPassword: string, newPassword: string) =>
      accountRequest<void>("/api/auth/password", { method: "POST", ...jsonBody({ currentPassword, newPassword }) }),
    /** Permanently deletes the signed-in account and everything it owns (account-deletion). */
    deleteAccount: (password: string) =>
      accountRequest<void>("/api/auth/account", { method: "DELETE", ...jsonBody({ password }) }),
  },

  /** The account's rooms and seats (room-membership, ADR 0017 M). */
  me: {
    rooms: () => accountRequest<MyRoomsResponse>("/api/me/rooms"),
    /** A hosted room's board, small, for its dashboard card (gm-dashboard). */
    roomPreview: (roomId: string) => accountRequest<RoomPreview>(`/api/me/rooms/${encodeURIComponent(roomId)}/preview`),
  },

  /** The signed-in GM's defaults for new rooms (gm-room-defaults, ADR 0066), checked on the way in. */
  roomDefaults: {
    get: async () => RoomDefaults.parse(await accountRequest<unknown>("/api/gm/settings")),
    save: async (defaults: RoomDefaults) =>
      RoomDefaults.parse(await accountRequest<unknown>("/api/gm/settings", { method: "PUT", ...jsonBody(defaults) })),
  },

  /** The account's active seat in an invite's room, if any (room-membership): Resume instead of joining twice. */
  inviteSeat: (inviteCode: string) => accountRequest<InviteSeatResponse>(`/api/invites/${encodeURIComponent(inviteCode)}/seat`),

  rooms: {
    /** Whether the room is a guest room (guest-gm-hosting), asked with the GM's room credential; 403 for anyone else. */
    async guestStatus(roomId: string, token: string): Promise<GuestRoomStatus> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/guest`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) throw await errorFrom(res);
      return (await res.json()) as GuestRoomStatus;
    },

    /** A new credential for the account's seat in the room, from this device (ADR 0017 M2). */
    seat: (roomId: string, guestToken: string) =>
      accountRequest<SeatResponse>(`/api/rooms/${encodeURIComponent(roomId)}/seat`, {
        method: "POST", ...jsonBody({ guestToken }),
      }),

    /** Keeps this browser's guest seat on the account (ADR 0017 M3), proven by its credential. */
    keep: (roomId: string, guestToken: string) =>
      accountRequest<void>(`/api/rooms/${encodeURIComponent(roomId)}/seat/keep`, {
        method: "POST", headers: { authorization: `Bearer ${guestToken}` },
      }),

    /** Deletes an owned room and everything in it, for good (KAN-72, ADR 0009). */
    async remove(roomId: string): Promise<void> {
      try {
        await accountRequest<void>(`/api/rooms/${encodeURIComponent(roomId)}`, { method: "DELETE" });
      } catch (err) {
        // 404: already deleted (another tab, a double click). Either way it is no longer this GM's room.
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
    },
  },

  /** A legacy GM device token, only to move what it owns into the account (ADR 0017 O2). */
  legacy: {
    summary: (gmToken: string) => legacyRequest<LegacySummary>(gmToken, "/api/gm/legacy"),
    claim: (gmToken: string) => legacyRequest<LegacySummary>(gmToken, "/api/gm/legacy/claim", { method: "POST" }),
    /** The rooms this token owns: a signed-out GM's guest rooms (guest-gm-hosting). */
    rooms: (gmToken: string) => legacyRequest<GmRoomSummary[]>(gmToken, "/api/gm/rooms"),
    /** Deletes one of them, for good. Already gone counts as deleted. */
    async removeRoom(gmToken: string, roomId: string): Promise<void> {
      const res = await apiFetch(`/api/rooms/${encodeURIComponent(roomId)}`, { method: "DELETE", headers: { [GM_TOKEN_HEADER]: gmToken } });
      if (!res.ok && res.status !== 404) throw await errorFrom(res);
    },
  },

  /**
   * Connecting an AI app to builds (FR-GM-26, ADR 0073, design D7): the consent page's two calls and
   * the build page's list and disconnect. Only the owner's signed-in session makes any of them.
   */
  studio: {
    async snapshot(buildId: string, signal?: AbortSignal): Promise<StudioSnapshot> {
      return StudioSnapshot.parse(await accountRequest<unknown>(`${buildUrl(buildId)}/studio`, { signal, cache: "no-store" }));
    },
    context: (buildId: string, context: StudioContext) => accountRequest<unknown>(`${buildUrl(buildId)}/studio/context`, { method: "POST", ...jsonBody(context) }),
    async inspect(buildId: string, mapKey: string, encounterKey: string | null) {
      const query = encounterKey === null ? "" : `?encounterKey=${encodeURIComponent(encounterKey)}`;
      return StudioInspection.parse(await accountRequest<unknown>(`${studioMapUrl(buildId, mapKey)}${query}`, { cache: "no-store" }));
    },
    async correctionHistory(buildId: string, mapKey: string) {
      return StudioCorrectionHistory.parse(await accountRequest<unknown>(`${studioMapUrl(buildId, mapKey)}/revisions`, { cache: "no-store" }));
    },
    async revisionView(buildId: string, mapKey: string, revisionId: string) {
      return StudioRevisionView.parse(await accountRequest<unknown>(`${studioMapUrl(buildId, mapKey)}/revisions/${encodeURIComponent(revisionId)}/view`, { cache: "no-store" }));
    },
    async createCorrection(buildId: string, mapKey: string, input: StudioCorrectionInput) {
      return StudioCorrectionReceipt.parse(await accountRequest<unknown>(`${studioMapUrl(buildId, mapKey)}/requests`, { method: "POST", ...jsonBody(input) }));
    },
    restoreRevision: (buildId: string, mapKey: string, input: StudioRestoreInput) =>
      accountRequest<{ revisionId: string }>(`${studioMapUrl(buildId, mapKey)}/restore`, { method: "POST", ...jsonBody(input) }),
    endCorrections: async (buildId: string, mapKey: string) => {
      await accountRequest<unknown>(studioMapUrl(buildId, mapKey), { method: "DELETE" });
    },
    /** The authorization request as the AI app sent it, checked by the server. */
    async checkRequest(query: string): Promise<StudioConsentCheck> {
      const res = await apiFetch(`/api/oauth/authorize${query}`);
      if (res.status === 401) onSignedOut();
      const body = await res.json().catch(() => ({})) as { error?: unknown; redirectTo?: unknown; reason?: unknown; studioAddress?: unknown } & Partial<StudioConsentRequest>;
      const consent = res.ok ? ConsentResponse.safeParse(body) : null;
      if (consent?.success) return { ok: true, request: consent.data };
      return {
        ok: false,
        status: res.status,
        error: typeof body.error === "string" ? body.error : t("api.requestFailed", { status: res.status }),
        redirectTo: typeof body.redirectTo === "string" ? body.redirectTo : null,
        reason: typeof body.reason === "string" ? body.reason : null,
        studioAddress: typeof body.studioAddress === "string" && /^https?:\/\//i.test(body.studioAddress) ? body.studioAddress : null,
      };
    },
    /** The owner's answer; the server says where to send the browser back to the AI app. */
    decide: (params: Record<string, string>, decision: "allow" | "deny", buildIds: string[]) =>
      accountRequest<{ redirectTo: string }>("/api/oauth/authorize", { method: "POST", ...jsonBody({ params, decision, buildIds }) }),
    grants: (buildId: string) => accountRequest<{ grants: StudioGrantView[] }>(`${buildUrl(buildId)}/grants`),
    /** Ends the whole connection, for every build it covers. */
    revoke: (buildId: string, grantId: string) => accountRequest<void>(`${buildUrl(buildId)}/grants/${encodeURIComponent(grantId)}`, { method: "DELETE" }),
  },

  /** AI builds: private drafts the owner reviews and publishes (FR-GM-26, FR-GM-27, ADR 0053). */
  builds: {
    list: () => accountRequest<BuildSummary[]>("/api/builds"),
    start: (name: string, choices: BuildChoices) => accountRequest<{ build: BuildSummary; pass: string; expiresAt: string }>("/api/builds", { method: "POST", ...jsonBody({ name, ...choices }) }),
    get: (id: string) => accountRequest<BuildDetail>(buildUrl(id)),
    /** What the owner lets their AI set up on maps (ADR 0053). Only the owner's session can change these. */
    setChoices: (id: string, choices: BuildChoices) => accountRequest<{ build: BuildSummary }>(`${buildUrl(id)}/choices`, { method: "PUT", ...jsonBody(choices) }),
    /** The owner's fix to a map's walls, doors and windows: the whole setup as the page has it, and the version it showed. */
    saveMapSetup: (id: string, key: string, setup: DraftMapSetup, updatedAt: string, token?: string, studioIds?: StudioOwnerIds) =>
      accountRequest<{ item: BuildItemView }>(`${buildUrl(id)}/maps/${encodeURIComponent(key)}/setup`, { method: "PUT", ...jsonBody({ setup, updatedAt, studioIds }, token) }),
    newPass: (id: string) => accountRequest<{ pass: string; expiresAt: string }>(`${buildUrl(id)}/pass`, { method: "POST" }),
    cancelPass: (id: string) => accountRequest<void>(`${buildUrl(id)}/pass`, { method: "DELETE" }),
    upload(id: string, file: File, kind: "map" | "token" | "uvtt") {
      const form = new FormData();
      form.append("file", file);
      return accountRequest<{ file: BuildFileView }>(`${buildUrl(id)}/files?kind=${kind}`, { method: "POST", body: form });
    },
    editCreature: (id: string, key: string, patch: Record<string, unknown>, token?: string) =>
      accountRequest<{ item: BuildItemView }>(`${buildUrl(id)}/creatures/${encodeURIComponent(key)}`, { method: "PATCH", ...jsonBody(patch, token) }),
    renameMap: (id: string, key: string, name: string, token?: string) =>
      accountRequest<{ item: BuildItemView }>(`${buildUrl(id)}/maps/${encodeURIComponent(key)}`, { method: "PATCH", ...jsonBody({ name }, token) }),
    confirmGrid: (id: string, key: string, grid: DraftProposedGrid, token?: string) =>
      accountRequest<{ item: BuildItemView }>(`${buildUrl(id)}/maps/${encodeURIComponent(key)}/grid`, { method: "POST", ...jsonBody(grid, token) }),
    editEncounter: (id: string, key: string, patch: Record<string, unknown>, token?: string) =>
      accountRequest<{ item: BuildItemView }>(`${buildUrl(id)}/encounters/${encodeURIComponent(key)}`, { method: "PATCH", ...jsonBody(patch, token) }),
    removeItem: (id: string, kind: BuildItemView["kind"], key: string) =>
      accountRequest<void>(`${buildUrl(id)}/items/${kind}/${encodeURIComponent(key)}`, { method: "DELETE" }),
    publish: (id: string, selection: { creatures: string[]; maps: string[]; encounters: string[]; reviewed: Record<string, string> }) =>
      accountRequest<{ published: BuildPublished }>(`${buildUrl(id)}/publish`, { method: "POST", ...jsonBody(selection) }),
    async reviewPublication(id: string, input: StudioPublishReviewInput) {
      return StudioPublishReview.parse(await accountRequest<unknown>(`${buildUrl(id)}/publish/review`, { method: "POST", ...jsonBody(input) }));
    },
    async commitPublication(id: string, input: StudioPublishCommitInput) {
      return StudioPublicationReceipt.parse(await accountRequest<unknown>(`${buildUrl(id)}/publish/commit`, { method: "POST", ...jsonBody(input) }));
    },
    confirmPublicationGrid: (id: string, input: StudioCandidate) =>
      accountRequest<{ revisionId: string }>(`${buildUrl(id)}/publish/grid`, { method: "POST", ...jsonBody(input) }),
    published: (id: string) => accountRequest<{ published: PublishedBuildItem[] }>(`${buildUrl(id)}/published`),
    removePublished: (id: string, ids?: string[], unpublishMap?: boolean) =>
      accountRequest<{ removed: number }>(`${buildUrl(id)}/remove-published`, { method: "POST", ...jsonBody({ ...(ids ? { ids } : {}), ...(unpublishMap ? { unpublishMap } : {}) }) }),
    discard: (id: string) => accountRequest<void>(buildUrl(id), { method: "DELETE" }),
  },

  /** The signed-in account's library (asset-library, ADR 0017 O1). */
  library: {
    list: () => accountRequest<LibraryAsset[]>("/api/library"),
    importUvtt(file: File) {
      const form = new FormData(); form.append("file", file);
      return accountRequest<LibraryUvttImportResponse>("/api/library/uvtt/imports", { method: "POST", body: form });
    },

    upload(file: File, fields: { kind: AssetKind; name: string; width: number; height: number }) {
      const form = new FormData();
      form.append("kind", fields.kind);
      form.append("name", fields.name);
      form.append("width", String(fields.width));
      form.append("height", String(fields.height));
      form.append("file", file);
      return accountRequest<LibraryAsset>("/api/library", { method: "POST", body: form });
    },

    update: (id: string, patch: { name?: string; grid?: GridSpec }) =>
      accountRequest<LibraryAsset>(`/api/library/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody(patch) }),

    /** The walls and fog prepared on a library map (ADR 0037). */
    preparation: (id: string) => accountRequest<LibraryPreparation>(`/api/library/${encodeURIComponent(id)}/preparation`),
    savePreparation: (id: string, change: SaveLibraryPreparation) => accountRequest<LibraryPreparation>(`/api/library/${encodeURIComponent(id)}/preparation`, { method: "PUT", ...jsonBody(change) }),
    board: (id: string) => accountRequest<LibraryMapBoard>(`/api/library/${encodeURIComponent(id)}/board`),
    /** The library map as last saved, as a UVTT file (ADR 0070). */
    async export(id: string) {
      const res = await apiFetch(`/api/library/${encodeURIComponent(id)}/export`);
      if (res.status === 401) onSignedOut();
      if (!res.ok) throw await errorFrom(res);
      return res.blob();
    },
    setBoard: (id: string, board: LibraryMapBoard) =>
      accountRequest<LibraryMapBoard>(`/api/library/${encodeURIComponent(id)}/board`, { method: "PUT", ...jsonBody(board) }),

    usage: (id: string) => accountRequest<LibraryUsageResponse>(`/api/library/${encodeURIComponent(id)}/usage`),

    remove: (id: string) => accountRequest<void>(`/api/library/${encodeURIComponent(id)}`, { method: "DELETE" }),

    /** Files several maps, token art, creatures, templates or animations in a folder, or in none (ADR 0075). */
    moveToFolder: (request: MoveToFolderRequest) =>
      accountRequest<MoveToFolderResponse>("/api/library/move-to-folder", { method: "POST", ...jsonBody(request) }),

    /** Reusable creatures placed from Add Token (library-creatures, ADR 0012). */
    creatures: {
      list: () => accountRequest<LibraryCreature[]>("/api/library/creatures"),
      create: (creature: CreateCreatureRequest) =>
        accountRequest<LibraryCreature>("/api/library/creatures", { method: "POST", ...jsonBody(creature) }),
      update: (id: string, patch: UpdateCreatureRequest) =>
        accountRequest<LibraryCreature>(`/api/library/creatures/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody(patch) }),
      remove: (id: string) =>
        accountRequest<void>(`/api/library/creatures/${encodeURIComponent(id)}`, { method: "DELETE" }),
      /** One change to several creatures, all or none: a folder move or shared values (ADR 0075). */
      updateMany: (request: BulkUpdateCreaturesRequest) =>
        accountRequest<LibraryCreature[]>("/api/library/creatures/bulk", { method: "PATCH", ...jsonBody(request) }),
      removeMany: (ids: string[]) =>
        accountRequest<BulkDeleteCreaturesResponse>("/api/library/creatures/bulk-delete", { method: "POST", ...jsonBody({ ids } satisfies BulkDeleteCreaturesRequest) }),
    },

    /** The GM's board animations for attacks and nukes (ADR 0038). */
    animations: {
      list: () => accountRequest<LibraryAnimation[]>("/api/library/animations"),
      create: (animation: CreateAnimationRequest) =>
        accountRequest<LibraryAnimation>("/api/library/animations", { method: "POST", ...jsonBody(animation) }),
      update: (id: string, patch: UpdateAnimationRequest) =>
        accountRequest<LibraryAnimation>(`/api/library/animations/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody(patch) }),
      remove: (id: string) =>
        accountRequest<void>(`/api/library/animations/${encodeURIComponent(id)}`, { method: "DELETE" }),
    },

    /** Encounter templates: a room's prepared board saved to the account (encounter-templates, ADR 0024). */
    encounters: {
      list: () => accountRequest<EncounterSummary[]>("/api/library/encounters"),
      save: (req: SaveEncounterRequest) =>
        accountRequest<EncounterSummary>("/api/library/encounters", { method: "POST", ...jsonBody(req) }),
      rename: (id: string, name: string) =>
        accountRequest<EncounterSummary>(`/api/library/encounters/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody({ name }) }),
      remove: (id: string) =>
        accountRequest<void>(`/api/library/encounters/${encodeURIComponent(id)}`, { method: "DELETE" }),
      preview: (id: string) => accountRequest<EncounterPreview>(`/api/library/encounters/${encodeURIComponent(id)}/preview`),
      /** Rebuilds a template from a room the GM owns, keeping its id and name (ADR 0033). */
      replaceFromRoom: (id: string, roomId: string) =>
        accountRequest<EncounterSummary>(`/api/library/encounters/${encodeURIComponent(id)}/from-room`, { method: "PUT", ...jsonBody({ roomId }) }),
    },

    /** Editing a template in a temporary room only this GM can enter (ADR 0033). Leaving is `rooms.remove`. */
    encounterEdits: {
      start: (req: StartEncounterEditRequest) =>
        accountRequest<StartEncounterEditResponse>("/api/library/encounter-edits", { method: "POST", ...jsonBody(req) }),
      get: (roomId: string) => accountRequest<EncounterEditSession>(`/api/library/encounter-edits/${encodeURIComponent(roomId)}`),
      save: (roomId: string, req: SaveEncounterEditRequest = {}) =>
        accountRequest<EncounterSummary>(`/api/library/encounter-edits/${encodeURIComponent(roomId)}/save`, { method: "POST", ...jsonBody(req) }),
    },

    /** Dice looks saved to the account (dice-looks, ADR 0017 O3). */
    dice: {
      list: () => accountRequest<DiceLooksResponse>("/api/library/dice"),
      create: (name: string) => accountRequest<DiceLookView>("/api/library/dice", { method: "POST", ...jsonBody({ name }) }),
      rename: (id: string, name: string) =>
        accountRequest<DiceLookView>(`/api/library/dice/${encodeURIComponent(id)}`, { method: "PATCH", ...jsonBody({ name }) }),
      remove: (id: string) => accountRequest<void>(`/api/library/dice/${encodeURIComponent(id)}`, { method: "DELETE" }),
      setFace(id: string, die: DieName, picture: Blob, size: { width: number; height: number }) {
        const form = new FormData();
        form.append("width", String(size.width));
        form.append("height", String(size.height));
        form.append("file", picture, `${die}.${picture.type === "image/png" ? "png" : "webp"}`);
        return accountRequest<DiceLookView>(`/api/library/dice/${encodeURIComponent(id)}/faces/${die}`, { method: "PUT", body: form });
      },
      resetFace: (id: string, die: DieName) =>
        accountRequest<DiceLookView>(`/api/library/dice/${encodeURIComponent(id)}/faces/${die}`, { method: "DELETE" }),
      setActive: (id: string | null) =>
        accountRequest<void>("/api/library/dice/active", { method: "PUT", ...jsonBody({ id }) }),
    },
  },
  feedback: {
    /**
     * Sends a report and its screenshots (FR-PL-11). Not an account request: anyone may send one,
     * and a signed-in browser's cookie goes along by itself, which is how the team can reply.
     */
    send: async (report: FeedbackReport, screenshots: readonly { blob: Blob; name: string }[], website = ""): Promise<FeedbackReceipt> => {
      const form = new FormData();
      form.append("report", JSON.stringify(report));
      form.append("website", website);
      for (const shot of screenshots) form.append("screenshots", shot.blob, shot.name);
      const res = await apiFetch("/api/feedback", { method: "POST", body: form });
      if (!res.ok) throw await errorFrom(res);
      return FeedbackReceipt.parse(await res.json());
    },
  },
};
