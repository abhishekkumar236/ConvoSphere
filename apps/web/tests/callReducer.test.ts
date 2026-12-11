import { describe, expect, it } from "vitest";
import { callReducer, initialCallState, type CallAction, type CallState } from "@/features/call/callReducer";
import { FakeTrack } from "./fakeMediaNode";

const run = (actions: CallAction[], from: CallState = initialCallState) => actions.reduce(callReducer, from);
const track = (kind: "audio" | "video") => new FakeTrack(kind).asTrack();

const joined: CallAction = {
  type: "joined",
  reply: {
    you: { userId: 1, username: "me", role: "host" },
    routerRtpCapabilities: {},
    participants: [{ userId: 2, username: "asha", role: "member" }],
    activeSpeaker: 2,
  },
};

describe("callReducer", () => {
  it("joining starts clean, dropping the last notice", () => {
    const state = run([{ type: "ended", notice: "Your connection to the call was lost." }, { type: "joining" }]);
    expect(state).toEqual({ ...initialCallState, status: "joining" });
  });

  it("mic and camera are on when their track exists", () => {
    const audioOnly = run([{ type: "local-media", audio: track("audio"), video: null }]);
    expect(audioOnly.local).toMatchObject({ micOn: true, cameraOn: false });
  });

  it("joined: in the call, with the others and the current speaker", () => {
    const state = run([{ type: "joining" }, joined]);
    expect(state.status).toBe("in-call");
    expect(state.me?.userId).toBe(1);
    expect(state.people).toEqual([{ userId: 2, username: "asha", role: "member", audio: null, video: null }]);
    expect(state.speakerId).toBe(2);
  });

  it("tracks attach to their owner, pause and go by consumer id", () => {
    const video = track("video");
    let state = run([
      joined,
      { type: "track-added", userId: 2, kind: "video", consumerId: "c-v", track: video, paused: false },
      { type: "track-added", userId: 2, kind: "audio", consumerId: "c-a", track: track("audio"), paused: true },
    ]);
    expect(state.people[0]?.video).toEqual({ consumerId: "c-v", track: video, paused: false });
    expect(state.people[0]?.audio?.paused).toBe(true);

    state = run([{ type: "track-paused", consumerId: "c-v", paused: true }], state);
    expect(state.people[0]?.video?.paused).toBe(true);

    state = run([{ type: "track-removed", consumerId: "c-v" }], state);
    expect(state.people[0]?.video).toBeNull();
    expect(state.people[0]?.audio).not.toBeNull();
  });

  it("a track for someone not in the call is dropped; unknown consumer ids change nothing", () => {
    const state = run([joined]);
    expect(run([{ type: "track-added", userId: 9, kind: "audio", consumerId: "c", track: track("audio"), paused: false }], state)).toBe(state);
    expect(run([{ type: "track-removed", consumerId: "nope" }], state)).toBe(state);
  });

  it("the same person joining again keeps their tracks; leaving clears them and the speaker", () => {
    let state = run([
      joined,
      { type: "track-added", userId: 2, kind: "audio", consumerId: "c-a", track: track("audio"), paused: false },
      { type: "person-joined", person: { userId: 2, username: "asha", role: "member" } },
    ]);
    expect(state.people).toHaveLength(1);
    expect(state.people[0]?.audio?.consumerId).toBe("c-a");

    state = run([{ type: "person-left", userId: 2 }], state);
    expect(state.people).toEqual([]);
    expect(state.speakerId).toBeNull();
  });

  it("mic and camera switch independently", () => {
    const state = run([
      { type: "local-media", audio: track("audio"), video: track("video") },
      { type: "sending", kind: "audio", on: false },
    ]);
    expect(state.local).toMatchObject({ micOn: false, cameraOn: true });
  });

  it("ended: back to idle with the notice, nothing of the call kept", () => {
    const state = run([joined, { type: "ended", notice: "The call server is restarting." }]);
    expect(state).toEqual({ ...initialCallState, notice: "The call server is restarting." });
  });
});
