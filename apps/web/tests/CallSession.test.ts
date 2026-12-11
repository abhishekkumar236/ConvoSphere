import { testFakeParameters } from "mediasoup-client";
import { describe, expect, it, vi } from "vitest";
import type { JoinCallResult } from "@/features/realtime/protocol";
import { CommandError } from "@/features/realtime/RealtimeClient";
import { callReducer, initialCallState, type CallAction } from "@/features/call/callReducer";
import { CallSession, JOIN_FAILED } from "@/features/call/CallSession";
import { MediaAccessError } from "@/features/call/LocalMedia";
import { callDeps, FakeNodeLink, settle } from "./fakeMediaNode";

function session(node: FakeNodeLink, overrides: Parameters<typeof callDeps>[1] = {}) {
  const actions: CallAction[] = [];
  const { deps, tracks } = callDeps(node, overrides);
  const call = new CallSession((action) => actions.push(action), deps);
  return { call, actions, tracks, deps, state: () => actions.reduce(callReducer, initialCallState) };
}

/** join-call answering ticket-1, ticket-2, ... (each ticket is single use). */
function tickets() {
  let issued = 0;
  return vi.fn<() => Promise<JoinCallResult>>(async () => ({
    ticket: `ticket-${++issued}`,
    expiresIn: 60,
    node: { id: "media-1", url: "ws://node.test/ws" },
  }));
}

/** What the node sends when it starts sending someone's mic or camera to this person. */
function consumerAdded(userId: number, kind: "audio" | "video", paused = false) {
  const params = testFakeParameters.generateConsumerRemoteParameters({
    codecMimeType: kind === "audio" ? "audio/opus" : "video/VP8",
  });
  return {
    event: "consumer-added" as const,
    data: { id: params.id, producerId: params.producerId, userId, kind, rtpParameters: params.rtpParameters, producerPaused: paused },
  };
}

describe("CallSession", () => {
  it("joins in the node's order: join, transports, mic and camera, receiving, layout", async () => {
    const node = new FakeNodeLink();
    const { call, state } = session(node);
    await call.start();

    expect(node.methods()).toEqual([
      "join",
      "create-transport",
      "create-transport",
      // mediasoup-client connects the send transport on its first produce.
      "connect-transport",
      "produce",
      "produce",
      "start-receiving",
      "set-layout",
    ]);
    expect(node.requests[1]?.data).toEqual({ direction: "send" });
    expect(node.requests[2]?.data).toEqual({ direction: "recv" });
    const video = node.requests[5]?.data as { kind: string; rtpParameters: { encodings: unknown[] } };
    expect(video.kind).toBe("video");
    // Simulcast: three qualities of the camera.
    expect(video.rtpParameters.encodings).toHaveLength(3);
    // One other person: their tile fills the stage.
    expect(node.requests[7]?.data).toEqual({ tiles: [{ userId: 2, size: "large", pinned: false }] });

    expect(state()).toMatchObject({ status: "in-call", me: { userId: 1 }, local: { micOn: true, cameraOn: true } });
    expect(state().people.map((p) => p.username)).toEqual(["asha"]);
  });

  it("asks for the camera and mic before the ticket; refused → a notice, no ticket spent", async () => {
    const node = new FakeNodeLink();
    const getTicket = vi.fn<() => Promise<JoinCallResult>>();
    const message = "ConvoSphere isn't allowed to use your camera or microphone.";
    const { call, state } = session(node, {
      getTicket,
      openMedia: () => Promise.reject(new MediaAccessError(message)),
    });
    await call.start();

    expect(getTicket).not.toHaveBeenCalled();
    expect(node.requests).toEqual([]);
    expect(state()).toEqual({ ...initialCallState, notice: message });
  });

  it("a refused ticket (WRONG_NODE) is replaced once; the refused socket's close doesn't end the call", async () => {
    const first = new FakeNodeLink({ join: () => ({ code: "WRONG_NODE" }) });
    const second = new FakeNodeLink();
    const links = [first, second];
    const getTicket = tickets();
    const { call, state } = session(first, { getTicket, connect: async () => links.shift() ?? second });

    await call.start();
    first.closeFromNode("join-refused");

    expect(getTicket).toHaveBeenCalledTimes(2);
    expect(first.closed).toBe(true);
    expect(second.requests[0]).toEqual({ method: "join", data: { ticket: "ticket-2" } });
    expect(state().status).toBe("in-call");
  });

  it("a full call is not retried", async () => {
    const node = new FakeNodeLink({ join: () => ({ code: "CALL_FULL" }) });
    const getTicket = tickets();
    const { call, state, tracks } = session(node, { getTicket });
    await call.start();

    expect(getTicket).toHaveBeenCalledTimes(1);
    expect(state()).toMatchObject({ status: "idle", notice: "This call is full. Try again when someone leaves." });
    // The camera light goes off.
    expect(tracks.video.readyState).toBe("ended");
  });

  it.each([
    ["MEDIA_UNAVAILABLE", "No call server is free right now. Try again in a minute."],
    ["TIMEOUT", JOIN_FAILED],
  ])("join-call failing with %s → %s", async (code, notice) => {
    const node = new FakeNodeLink();
    const { call, state } = session(node, { getTicket: () => Promise.reject(new CommandError(code, "no")) });
    await call.start();
    expect(state()).toMatchObject({ status: "idle", notice });
  });

  it("receives others' tracks: consume, resume on the node, show; and drops them when closed", async () => {
    const node = new FakeNodeLink();
    const { call, state } = session(node);
    await call.start();

    const added = consumerAdded(2, "video");
    node.emit(added);
    await settle();

    expect(node.requests.at(-1)).toEqual({ method: "resume-consumer", data: { consumerId: added.data.id } });
    expect(state().people[0]?.video).toMatchObject({ consumerId: added.data.id, paused: false });

    node.emit({ event: "producer-paused", data: { consumerId: added.data.id, userId: 2, kind: "video" } });
    await settle();
    expect(state().people[0]?.video?.paused).toBe(true);

    node.emit({ event: "consumer-closed", data: { consumerId: added.data.id } });
    await settle();
    expect(state().people[0]?.video).toBeNull();
  });

  it("people joining and leaving change the layout the node is told", async () => {
    const node = new FakeNodeLink();
    const { call, state } = session(node);
    await call.start();

    node.emit({ event: "participant-joined", data: { userId: 3, username: "meera", role: "member" } });
    await settle();
    expect(node.requests.at(-1)).toEqual({
      method: "set-layout",
      data: {
        tiles: [
          { userId: 2, size: "medium", pinned: false },
          { userId: 3, size: "medium", pinned: false },
        ],
      },
    });

    node.emit({ event: "active-speaker", data: { userId: 3 } });
    await settle();
    expect(state().speakerId).toBe(3);

    node.emit({ event: "participant-left", data: { userId: 2 } });
    await settle();
    expect(node.requests.at(-1)?.data).toEqual({ tiles: [{ userId: 3, size: "large", pinned: false }] });
    expect(state().people.map((p) => p.userId)).toEqual([3]);
  });

  it.each([
    [0, "large"],
    [1, "large"],
    [2, "medium"],
    [4, "medium"],
    [5, "small"],
    [15, "small"],
  ])("%i others → %s tiles", (others, size) => {
    expect(CallSession.tileSize(others)).toBe(size);
  });

  it("the node's last word explains the end: replaced", async () => {
    const node = new FakeNodeLink();
    const { call, state, tracks } = session(node);
    await call.start();

    node.emit({ event: "replaced", data: {} });
    node.closeFromNode("replaced");

    expect(state()).toMatchObject({
      status: "idle",
      notice: "You joined this call somewhere else, in another tab or on another device.",
    });
    expect(tracks.audio.readyState).toBe("ended");
    expect(tracks.video.readyState).toBe("ended");
  });

  it("removed because the room was deleted, and a dropped connection, each say so", async () => {
    const deleted = new FakeNodeLink();
    const first = session(deleted);
    await first.call.start();
    deleted.emit({ event: "removed", data: { reason: "room-deleted" } });
    deleted.closeFromNode("removed");
    expect(first.state().notice).toBe("The room was deleted, so the call ended.");

    const dropped = new FakeNodeLink();
    const second = session(dropped);
    await second.call.start();
    dropped.closeFromNode("lost");
    expect(second.state().notice).toBe("Your connection to the call was lost. Join again to continue.");
  });

  it("mic off: paused here at once, then the node is told", async () => {
    const node = new FakeNodeLink();
    const { call, state } = session(node);
    await call.start();

    await call.setSending("audio", false);
    expect(node.requests.at(-1)).toEqual({ method: "pause-producer", data: { producerId: "producer-audio" } });
    expect(state().local.micOn).toBe(false);

    // Already off: nothing to do.
    const count = node.requests.length;
    await call.setSending("audio", false);
    expect(node.requests).toHaveLength(count);

    await call.setSending("audio", true);
    expect(node.requests.at(-1)).toEqual({ method: "resume-producer", data: { producerId: "producer-audio" } });
    expect(state().local.micOn).toBe(true);
  });

  it("leave: tells the node, closes the socket, turns the camera off, no notice", async () => {
    const node = new FakeNodeLink();
    const { call, state, tracks } = session(node);
    await call.start();

    call.leave();

    expect(node.requests.at(-1)?.method).toBe("leave");
    expect(node.closed).toBe(true);
    expect(tracks.video.readyState).toBe("ended");
    expect(state()).toEqual(initialCallState);
  });

  it("leaving the page while the browser asks for the camera: no ticket, and the camera is let go", async () => {
    const node = new FakeNodeLink();
    const getTicket = vi.fn<() => Promise<JoinCallResult>>();
    const { deps, tracks } = callDeps(node, { getTicket });
    let grant: () => void = () => undefined;
    // The permission prompt is still open...
    const openMedia = () =>
      new Promise<Awaited<ReturnType<typeof deps.openMedia>>>((resolve) => {
        grant = () => resolve({ audio: tracks.audio.asTrack(), video: tracks.video.asTrack() });
      });
    const call = new CallSession(() => undefined, { ...deps, openMedia });

    const started = call.start();
    call.stop(); // ...when the page goes away,
    grant(); // and then the person clicks Allow.
    await started;

    expect(getTicket).not.toHaveBeenCalled();
    expect(tracks.video.readyState).toBe("ended");
  });

  it("a node that stops answering mid-join ends the attempt when its socket closes", async () => {
    const node = new FakeNodeLink({ "start-receiving": () => "silent" });
    const { call, state } = session(node);
    const started = call.start();
    await settle();

    node.closeFromNode("node-stopping");
    await started;

    expect(state()).toMatchObject({ status: "idle", notice: "The call server is restarting. Join again in a moment." });
  });
});
