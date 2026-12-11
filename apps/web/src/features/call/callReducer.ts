import type { CallParticipant, JoinReply } from "./callProtocol";

/**
 * idle      not on the call (never joined, left, or it ended: see `notice`)
 * joining   camera/mic permission, ticket, media node, transports
 * in-call   on the call: tiles and controls are shown
 */
export type CallStatus = "idle" | "joining" | "in-call";

/** Something received from another person. `paused`: they turned it off (mic off, camera off). */
export interface RemoteTrack {
  consumerId: string;
  track: MediaStreamTrack;
  paused: boolean;
}

/** Someone else on the call. No video track = camera off, or the node isn't sending it (layout). */
export interface CallPerson extends CallParticipant {
  audio: RemoteTrack | null;
  video: RemoteTrack | null;
}

export interface CallState {
  status: CallStatus;
  /** Why the last attempt or call ended, for people. null when left on purpose. */
  notice: string | null;
  me: CallParticipant | null;
  /** This person's own tracks (the video is the self view) and whether they are sent. */
  local: { audio: MediaStreamTrack | null; video: MediaStreamTrack | null; micOn: boolean; cameraOn: boolean };
  /** Everyone else, in the order they joined. */
  people: CallPerson[];
  speakerId: number | null;
}

export type CallAction =
  | { type: "joining" }
  | { type: "local-media"; audio: MediaStreamTrack | null; video: MediaStreamTrack | null }
  | { type: "joined"; reply: JoinReply }
  | { type: "person-joined"; person: CallParticipant }
  | { type: "person-left"; userId: number }
  | { type: "track-added"; userId: number; kind: "audio" | "video"; consumerId: string; track: MediaStreamTrack; paused: boolean }
  | { type: "track-removed"; consumerId: string }
  | { type: "track-paused"; consumerId: string; paused: boolean }
  | { type: "speaker"; userId: number }
  | { type: "sending"; kind: "audio" | "video"; on: boolean }
  | { type: "ended"; notice: string | null };

const NO_LOCAL: CallState["local"] = { audio: null, video: null, micOn: false, cameraOn: false };

export const initialCallState: CallState = {
  status: "idle",
  notice: null,
  me: null,
  local: NO_LOCAL,
  people: [],
  speakerId: null,
};

const withTracks = (person: CallParticipant): CallPerson => ({ ...person, audio: null, video: null });

/** Applies `change` to the track with this consumer id, wherever it is. */
function updateTrack(state: CallState, consumerId: string, change: (track: RemoteTrack) => RemoteTrack | null): CallState {
  let found = false;
  const people = state.people.map((person) => {
    if (person.audio?.consumerId === consumerId) {
      found = true;
      return { ...person, audio: change(person.audio) };
    }
    if (person.video?.consumerId === consumerId) {
      found = true;
      return { ...person, video: change(person.video) };
    }
    return person;
  });
  return found ? { ...state, people } : state;
}

export function callReducer(state: CallState, action: CallAction): CallState {
  switch (action.type) {
    case "joining":
      return { ...initialCallState, status: "joining" };
    case "local-media":
      return {
        ...state,
        local: { audio: action.audio, video: action.video, micOn: action.audio !== null, cameraOn: action.video !== null },
      };
    case "joined":
      return {
        ...state,
        status: "in-call",
        me: action.reply.you,
        people: action.reply.participants.map(withTracks),
        speakerId: action.reply.activeSpeaker,
      };
    case "person-joined": {
      // The same person joining again (another tab) keeps the tracks the node hasn't closed yet.
      const known = state.people.find((p) => p.userId === action.person.userId);
      if (known) {
        return { ...state, people: state.people.map((p) => (p === known ? { ...p, ...action.person } : p)) };
      }
      return { ...state, people: [...state.people, withTracks(action.person)] };
    }
    case "person-left":
      return {
        ...state,
        people: state.people.filter((p) => p.userId !== action.userId),
        speakerId: state.speakerId === action.userId ? null : state.speakerId,
      };
    case "track-added": {
      const track: RemoteTrack = { consumerId: action.consumerId, track: action.track, paused: action.paused };
      // Tracks come after their owner's participant-joined; one without an owner is dropped.
      if (!state.people.some((p) => p.userId === action.userId)) return state;
      return {
        ...state,
        people: state.people.map((p) => (p.userId === action.userId ? { ...p, [action.kind]: track } : p)),
      };
    }
    case "track-removed":
      return updateTrack(state, action.consumerId, () => null);
    case "track-paused":
      return updateTrack(state, action.consumerId, (track) => ({ ...track, paused: action.paused }));
    case "speaker":
      return { ...state, speakerId: action.userId };
    case "sending":
      return {
        ...state,
        local: action.kind === "audio" ? { ...state.local, micOn: action.on } : { ...state.local, cameraOn: action.on },
      };
    case "ended":
      return { ...initialCallState, notice: action.notice };
  }
}
