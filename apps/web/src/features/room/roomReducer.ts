import type { CallSummary, ChatMessage, EnterRoomResult, Participant, RoomEvent } from "@/features/realtime/protocol";

/**
 * connecting   first connection and enter-room
 * not-member   the room exists, but this person isn't a member (offer "Join")
 * ready        in the room: people, chat and call are live
 * reconnecting network lost; MQTT.js is retrying (what's shown may be out of date)
 * replaced     the same account opened the room in another tab, which took the connection
 * gone         the room was deleted, or this person was removed from it
 * failed       couldn't connect at all (see `error`)
 */
export type RoomStatus = "connecting" | "not-member" | "ready" | "reconnecting" | "replaced" | "gone" | "failed";

export interface RoomState {
  status: RoomStatus;
  error: string | null;
  role: "host" | "member" | null;
  hostId: number | null;
  /** Who's in the room, oldest first. */
  participants: Participant[];
  /** The chat, oldest first, one entry per message id. */
  messages: ChatMessage[];
  /** Older messages exist than the first one shown. */
  hasEarlier: boolean;
  call: CallSummary | null;
}

export type RoomAction =
  | { type: "connecting" }
  | { type: "entered"; result: EnterRoomResult }
  | { type: "not-member" }
  /** A get-messages page. "latest"/"earlier" pages come newest first; "after" pages oldest first. */
  | { type: "messages"; page: "latest" | "earlier" | "after"; messages: ChatMessage[]; hasMore: boolean }
  | { type: "event"; event: RoomEvent }
  | { type: "connection"; status: "reconnecting" | "replaced" }
  | { type: "gone" }
  | { type: "failed"; error: string };

export const initialRoomState: RoomState = {
  status: "connecting",
  error: null,
  role: null,
  hostId: null,
  participants: [],
  messages: [],
  hasEarlier: false,
  call: null,
};

/** Orders message ids "<ms>-<n>": "1700-2" < "1700-10" < "1701-0". */
export function compareMessageIds(a: string, b: string): number {
  const [aMs = 0, aN = 0] = a.split("-").map(Number);
  const [bMs = 0, bN = 0] = b.split("-").map(Number);
  return aMs - bMs || aN - bN;
}

/** Adds messages, dropping ones already shown (events and replies can repeat), oldest first. */
function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  let added = false;
  for (const message of incoming) {
    if (byId.has(message.id)) continue;
    byId.set(message.id, message);
    added = true;
  }
  // Same array when nothing changed, so React skips the re-render.
  if (!added) return current;
  return [...byId.values()].sort((a, b) => compareMessageIds(a.id, b.id));
}

function applyEvent(state: RoomState, event: RoomEvent): RoomState {
  switch (event.event) {
    case "participant-entered":
      // Also sent when someone renews their room token: already listed → nothing changes.
      if (state.participants.some((p) => p.id === event.user.id)) return state;
      return {
        ...state,
        participants: [...state.participants, { ...event.user, enteredAt: event.enteredAt }],
      };
    case "participant-exited":
      return { ...state, participants: state.participants.filter((p) => p.id !== event.user.id) };
    case "message-sent":
      return { ...state, messages: mergeMessages(state.messages, [event.message]) };
    case "call-started":
      return { ...state, call: { startedAt: event.startedAt, participants: state.call?.participants ?? 0 } };
    case "call-joined":
    case "call-left":
      return {
        ...state,
        call: { startedAt: state.call?.startedAt ?? new Date().toISOString(), participants: event.participants },
      };
    case "call-ended":
      return { ...state, call: null };
  }
}

export function roomReducer(state: RoomState, action: RoomAction): RoomState {
  switch (action.type) {
    case "connecting":
      return { ...state, status: "connecting", error: null };
    case "entered":
      // The reply is the truth after (re)entering: it replaces the list and the call.
      return {
        ...state,
        status: "ready",
        error: null,
        role: action.result.membership.role,
        hostId: action.result.room.hostId,
        participants: action.result.participants,
        call: action.result.call,
      };
    case "not-member":
      return { ...state, status: "not-member" };
    case "messages": {
      const messages = mergeMessages(state.messages, action.messages);
      // Only pages going back in time say whether there is more history.
      const hasEarlier = action.page === "after" ? state.hasEarlier : action.hasMore;
      return { ...state, messages, hasEarlier };
    }
    case "event":
      return applyEvent(state, action.event);
    case "connection":
      // A room the person can't use any more stays that way.
      return state.status === "gone" ? state : { ...state, status: action.status };
    case "gone":
      return { ...state, status: "gone" };
    case "failed":
      return { ...state, status: "failed", error: action.error };
  }
}
