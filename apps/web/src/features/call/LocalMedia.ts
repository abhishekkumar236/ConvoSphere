/** This person's mic and camera; either can be missing, not both. */
export interface LocalTracks {
  audio: MediaStreamTrack | null;
  video: MediaStreamTrack | null;
}

/** The camera or mic couldn't be used. `message` is written for people. */
export class MediaAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaAccessError";
  }
}

/** 720p when the camera can; the node sends others a lower quality when that's all they show. */
const VIDEO: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };

/**
 * Opens the mic and camera for a call, asking the browser's permission:
 *   const tracks = await new LocalMedia(navigator.mediaDevices).open();
 */
export class LocalMedia {
  /** undefined: the browser hides mediaDevices on pages that aren't https (localhost excepted). */
  constructor(private readonly mediaDevices: MediaDevices | undefined) {}

  /**
   * Mic and camera. Without a camera: the mic alone; without a mic: the camera alone.
   * Throws MediaAccessError (permission refused, device busy, none found, insecure page).
   */
  async open(): Promise<LocalTracks> {
    if (!this.mediaDevices?.getUserMedia) {
      throw new MediaAccessError("Calls need a secure connection (https). Open ConvoSphere over https, then try again.");
    }
    const tries: MediaStreamConstraints[] = [{ audio: true, video: VIDEO }, { audio: true }, { video: VIDEO }];
    for (const constraints of tries) {
      try {
        const stream = await this.mediaDevices.getUserMedia(constraints);
        return { audio: stream.getAudioTracks()[0] ?? null, video: stream.getVideoTracks()[0] ?? null };
      } catch (error) {
        if (!this.isMissingDevice(error)) throw new MediaAccessError(this.describe(error));
      }
    }
    throw new MediaAccessError("No camera or microphone was found. Connect one, then try again.");
  }

  private isMissingDevice(error: unknown): boolean {
    return error instanceof Error && (error.name === "NotFoundError" || error.name === "OverconstrainedError");
  }

  private describe(error: unknown): string {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "ConvoSphere isn't allowed to use your camera or microphone. Allow them in your browser's site settings, then try again.";
    }
    if (name === "NotReadableError" || name === "AbortError") {
      return "Your camera or microphone is in use by another app. Close that app, then try again.";
    }
    return "Couldn't start your camera or microphone. Try again.";
  }
}
