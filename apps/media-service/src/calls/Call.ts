import type { types } from "mediasoup";
import type { CallParticipantInfo } from "types";
import { SignalingError } from "../errors.js";
import type { RouterPlacement } from "../workers/WorkerPool.js";
import type { Participant } from "./Participant.js";

/** Why a call closed. "empty" = nobody for EMPTY_CLOSE_MS; the others end every session. */
export type CallCloseReason = "empty" | "call-failed" | "node-stopping";

/**
 * One room's call on this node: a mediasoup router (on one worker) and the people in it.
 *   join   → newest session wins: the same user's older session is ended ("replaced")
 *   leave  → their transports close; the others get participant-left
 *   empty for 30 s → closed (time to rejoin after a blip); a join in between keeps it
 *   worker died → closed, everyone gets call-failed
 * Everyone receives everyone (audio and video): enough for 1-to-1. Step 4 adds subscriptions.
 */
export class Call {
  static readonly MAX_PARTICIPANTS = 16;
  static readonly EMPTY_CLOSE_MS = 30_000;
  /** Opus for audio, VP8 for video: what every current browser can send and receive. */
  static readonly MEDIA_CODECS: types.RouterRtpCodecCapability[] = [
    { kind: "audio", mimeType: "audio/opus", clockRate: 48000, channels: 2 },
    { kind: "video", mimeType: "video/VP8", clockRate: 90000 },
  ];

  readonly roomId: number;
  readonly placement: RouterPlacement;
  private readonly participants = new Map<number, Participant>();
  private readonly onClosed: (call: Call, reason: CallCloseReason) => void;
  private emptyTimer: NodeJS.Timeout | null = null;
  private isClosed = false;

  constructor(roomId: number, placement: RouterPlacement, onClosed: (call: Call, reason: CallCloseReason) => void) {
    this.roomId = roomId;
    this.placement = placement;
    this.onClosed = onClosed;
    placement.router.once("workerclose", () => this.close("call-failed"));
    this.startEmptyTimer();
  }

  get router(): types.Router {
    return this.placement.router;
  }

  get closed(): boolean {
    return this.isClosed;
  }

  get size(): number {
    return this.participants.size;
  }

  get consumerCount(): number {
    let count = 0;
    for (const participant of this.participants.values()) count += participant.consumerCount;
    return count;
  }

  /** Adds `participant`; returns who else is in the call. Throws CALL_FULL. */
  join(participant: Participant): CallParticipantInfo[] {
    if (this.isClosed) throw new Error(`Call for room ${this.roomId} is closed`);
    const previous = this.participants.get(participant.userId);
    if (!previous && this.participants.size >= Call.MAX_PARTICIPANTS) {
      throw new SignalingError("CALL_FULL", `This call already has ${Call.MAX_PARTICIPANTS} people`);
    }
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    this.emptyTimer = null;

    if (previous) {
      this.participants.delete(previous.userId);
      previous.end("replaced");
      previous.close();
      this.broadcast("participant-left", { userId: previous.userId });
    }
    this.participants.set(participant.userId, participant);
    this.broadcast("participant-joined", participant.info, participant.userId);
    console.info(`[CALL] Room ${this.roomId}: user ${participant.userId} joined (${this.size} in call)`);
    return [...this.participants.values()].filter((p) => p !== participant).map((p) => p.info);
  }

  /** Removes `participant` (if it is still the user's current session) and closes its transports. */
  leave(participant: Participant, reason: "left" | "disconnected"): void {
    participant.close();
    if (this.participants.get(participant.userId) !== participant) return;
    this.participants.delete(participant.userId);
    this.broadcast("participant-left", { userId: participant.userId });
    void this.logRouter(`user ${participant.userId} ${reason}`);
    if (this.participants.size === 0) this.startEmptyTimer();
  }

  /** A new producer of `owner`: sent to everyone else who is receiving. */
  async producerAdded(owner: Participant, producer: types.Producer): Promise<void> {
    await Promise.all(
      [...this.participants.values()]
        .filter((p) => p !== owner)
        .map((p) => p.consume(owner, producer, this.router).catch((error: unknown) => this.logConsumeError(error)))
    );
  }

  /** `receiver` started receiving: send it every producer the others already have. */
  async sendExisting(receiver: Participant): Promise<void> {
    const work: Promise<void>[] = [];
    for (const owner of this.participants.values()) {
      if (owner === receiver) continue;
      for (const producer of owner.sending) {
        work.push(receiver.consume(owner, producer, this.router).catch((error: unknown) => this.logConsumeError(error)));
      }
    }
    await Promise.all(work);
  }

  /** Ends every session (unless the call is just empty) and closes the router. Safe to repeat. */
  close(reason: CallCloseReason): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    for (const participant of this.participants.values()) {
      if (reason !== "empty") participant.end(reason);
      participant.close();
    }
    this.participants.clear();
    this.router.close();
    console.info(`[CALL] Room ${this.roomId}: call closed (${reason})`);
    this.onClosed(this, reason);
  }

  private broadcast(event: string, data: object, exceptUserId?: number): void {
    for (const participant of this.participants.values()) {
      if (participant.userId !== exceptUserId) participant.notify(event, data);
    }
  }

  private startEmptyTimer(): void {
    this.emptyTimer = setTimeout(() => this.close("empty"), Call.EMPTY_CLOSE_MS);
  }

  /** What mediasoup itself still holds for this call: proves a leave left nothing behind. */
  private async logRouter(what: string): Promise<void> {
    try {
      const dump = await this.router.dump();
      console.info(
        `[CALL] Room ${this.roomId}: ${what}; ${this.size} in call; router has ` +
          `${dump.transportIds.length} transports, ${dump.mapProducerIdConsumerIds.length} producers, ` +
          `${dump.mapConsumerIdProducerId.length} consumers`
      );
    } catch {
      // The router closed meanwhile (last leave + worker death): nothing to report.
    }
  }

  private logConsumeError(error: unknown): void {
    console.error(`[CALL] Room ${this.roomId}: could not create a consumer:`, (error as Error).message);
  }
}
