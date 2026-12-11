import { describe, expect, it, vi } from "vitest";
import { LocalMedia } from "@/features/call/LocalMedia";
import { FakeTrack } from "./fakeMediaNode";

type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

/** A browser error, as getUserMedia throws them (a DOMException with a name). */
const refusal = (name: string) => Object.assign(new Error(name), { name });

/** A stream with the tracks the constraints ask for. */
function grant(constraints: MediaStreamConstraints): MediaStream {
  const audio = constraints.audio ? [new FakeTrack("audio").asTrack()] : [];
  const video = constraints.video ? [new FakeTrack("video").asTrack()] : [];
  // LocalMedia reads only these two methods of the stream.
  return { getAudioTracks: () => audio, getVideoTracks: () => video } as unknown as MediaStream;
}

/** mediaDevices whose getUserMedia answers with `answer` for each call, in order. */
function devices(...answers: Array<"grant" | string>) {
  const getUserMedia = vi.fn<GetUserMedia>(async (constraints) => {
    const answer = answers[getUserMedia.mock.calls.length - 1];
    if (answer === "grant") return grant(constraints);
    throw refusal(answer ?? "NotFoundError");
  });
  // LocalMedia uses only getUserMedia.
  return { mediaDevices: { getUserMedia } as unknown as MediaDevices, getUserMedia };
}

describe("LocalMedia", () => {
  it("opens mic and camera together", async () => {
    const { mediaDevices, getUserMedia } = devices("grant");
    const tracks = await new LocalMedia(mediaDevices).open();
    expect(tracks.audio?.kind).toBe("audio");
    expect(tracks.video?.kind).toBe("video");
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("no camera: the mic alone", async () => {
    const { mediaDevices } = devices("NotFoundError", "grant");
    const tracks = await new LocalMedia(mediaDevices).open();
    expect(tracks).toMatchObject({ video: null, audio: { kind: "audio" } });
  });

  it("no mic either way: the camera alone", async () => {
    const { mediaDevices } = devices("NotFoundError", "NotFoundError", "grant");
    const tracks = await new LocalMedia(mediaDevices).open();
    expect(tracks).toMatchObject({ audio: null, video: { kind: "video" } });
  });

  it("nothing found: says so", async () => {
    const { mediaDevices } = devices("NotFoundError", "NotFoundError", "NotFoundError");
    await expect(new LocalMedia(mediaDevices).open()).rejects.toThrow("No camera or microphone was found");
  });

  it.each([
    ["NotAllowedError", "isn't allowed to use your camera or microphone"],
    ["NotReadableError", "in use by another app"],
    ["TypeError", "Couldn't start your camera or microphone"],
  ])("%s: stops at once with a reason people can act on", async (name, text) => {
    const { mediaDevices, getUserMedia } = devices(name);
    await expect(new LocalMedia(mediaDevices).open()).rejects.toMatchObject({ name: "MediaAccessError", message: expect.stringContaining(text) });
    // A refusal isn't retried with fewer devices: the answer wouldn't change.
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it("no mediaDevices (a page that isn't https): asks for https", async () => {
    await expect(new LocalMedia(undefined).open()).rejects.toThrow("Calls need a secure connection (https)");
  });
});
