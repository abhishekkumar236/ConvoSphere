import type { types } from "mediasoup";
import type { CallParticipantInfo, LayoutTile, RemovedReason } from "types";
import { SignalingError } from "../errors.js";
import { SubscriptionPolicy } from "../subscriptions/SubscriptionPolicy.js";
import type { RouterPlacement } from "../workers/WorkerPool.js";
import type { Participant } from "./Participant.js";

/** Why a call closed. "empty" = nobody for EMPTY_CLOSE_MS; the others end every session. */
export type CallCloseReason = "empty" | "call-failed" | "node-stopping" | "room-deleted";

/** Who is told about the call's life (CallRegistry: Redis count, call events). */
export interface CallListener {
  /** Someone new is in the call (a replaced session isn't new). */
  joined(call: Call, who: CallParticipantInfo): void;
  left(call: Call, userId: number): void;
  closed(call: Call, reason: CallCloseReason): void;
}

/**
 * One room's call on this node: a mediasoup router (on one worker), an active-speaker observer
 * and the people in it.
 *   join   → newest session wins: the same user's older session is ended ("replaced")
 *   leave  → their transports close; the others get participant-left
 *   empty for 30 s → closed (time to rejoin after a blip); a join in between keeps it
 *   worker died → closed, everyone gets call-failed
 * What each person receives is decided again (refresh) whenever a track starts, someone leaves,
 * their layout changes or the active speaker changes: everyone's audio, cameras by SubscriptionPolicy.
 */
export class Call {
  static readonly MAX_PARTICIPANTS = 16;
  static readonly EMPTY_CLOSE_MS = 30_000;
  /** How often mediasoup re-evaluates the dominant speaker. */
  static readonly SPEAKER_INTERVAL_MS = 300;
  /** Opus for audio, VP8 for video: what every current browser can send and receive (VP8: simulcast too). */
  static readonly MEDIA_CODECS: types.RouterRtpCodecCapability[] = [
    { kind: "audio", mimeType: "audio/opus", clockRate: 48000, channels: 2 },
    { kind: "video", mimeType: "video/VP8", clockRate: 90000 },
  ];

  readonly roomId: number;
  /** When join-call first claimed it (from call:{roomId}): the same time enter-room reports. */
  readonly startedAt: string;
  readonly placement: RouterPlacement;
  private readonly speakers: types.ActiveSpeakerObserver;
  private readonly participants = new Map<number, Participant>();
  private readonly listener: CallListener;
  private emptyTimer: NodeJS.Timeout | null = null;
  private speakerId: number | null = null;
  private isClosed = false;

  /** The call on `placement`'s router; the router is closed if the observer can't be created. */
  static async create(roomId: number, startedAt: string, placement: RouterPlacement, listener: CallListener): Promise<Call> {
    try {
      const speakers = await placement.router.createActiveSpeakerObserver({ interval: Call.SPEAKER_INTERVAL_MS });
      return new Call(roomId, startedAt, placement, speakers, listener);
    } catch (error) {
      placement.router.close();
      throw error;
    }
  }

  private constructor(
    roomId: number,
    startedAt: string,
    placement: RouterPlacement,
    speakers: types.ActiveSpeakerObserver,
    listener: CallListener
  ) {
    this.roomId = roomId;
    this.startedAt = startedAt;
    this.placement = placement;
    this.speakers = speakers;
    this.listener = listener;
    placement.router.once("workerclose", () => this.close("call-failed"));
    speakers.on("dominantspeaker", ({ producer }) => this.speakerChanged(producer));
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

  get activeSpeaker(): number | null {
    return this.speakerId;
  }

  /** Who is in the call: [42, 43]. */
  get memberIds(): number[] {
    return [...this.participants.keys()];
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
    if (!previous) this.listener.joined(this, participant.info);
    return [...this.participants.values()].filter((p) => p !== participant).map((p) => p.info);
  }

  /** Removes `participant` (if it is still the user's current session) and closes its transports. */
  leave(participant: Participant, reason: "left" | "disconnected" | "removed"): void {
    participant.close();
    if (this.participants.get(participant.userId) !== participant) return;
    this.participants.delete(participant.userId);
    this.broadcast("participant-left", { userId: participant.userId });
    this.listener.left(this, participant.userId);
    void this.logRouter(`user ${participant.userId} ${reason}`);
    if (this.participants.size === 0) this.startEmptyTimer();
    // A camera fewer: someone limited to 9 may get another one now.
    void this.refreshAll();
  }

  /** A new track of `owner`: the active-speaker observer hears mics; everyone else may receive it. */
  async producerAdded(owner: Participant, producer: types.Producer): Promise<void> {
    if (producer.kind === "audio") {
      try {
        await this.speakers.addProducer({ producerId: producer.id });
      } catch (error) {
        // The call still works, without speaker detection for this mic.
        console.error(`[CALL] Room ${this.roomId}: could not watch a mic for the active speaker:`, (error as Error).message);
      }
    }
    await this.refreshAll(owner);
  }

  /** `receiver`'s layout changed (set-layout). */
  async setLayout(receiver: Participant, tiles: LayoutTile[]): Promise<void> {
    receiver.layout = tiles;
    await this.refresh(receiver);
  }

  /** Decides again what everyone (but `except`) receives. */
  async refreshAll(except?: Participant): Promise<void> {
    await Promise.all([...this.participants.values()].filter((p) => p !== except).map((p) => this.refresh(p)));
  }

  /** Decides again what `receiver` receives: in its queue, after any earlier change. Errors are logged. */
  async refresh(receiver: Participant): Promise<void> {
    try {
      await receiver.enqueue(() => this.apply(receiver));
    } catch (error) {
      console.error(`[CALL] Room ${this.roomId}: could not update what user ${receiver.userId} receives:`, (error as Error).message);
    }
  }

  /** Takes `userId` out of the call (no longer a member): `removed {reason}`, then their socket closes. */
  remove(userId: number, reason: RemovedReason): void {
    const participant = this.participants.get(userId);
    if (!participant) return;
    console.info(`[CALL] Room ${this.roomId}: removing user ${userId} (${reason})`);
    participant.end("removed", { reason });
    this.leave(participant, "removed");
  }

  /** Ends every session (unless the call is just empty) and closes the router. Safe to repeat. */
  close(reason: CallCloseReason): void {
    if (this.isClosed) return;
    this.isClosed = true;
    if (this.emptyTimer) clearTimeout(this.emptyTimer);
    for (const participant of this.participants.values()) {
      if (reason === "room-deleted") participant.end("removed", { reason });
      else if (reason !== "empty") participant.end(reason);
      participant.close();
    }
    this.participants.clear();
    this.router.close();
    console.info(`[CALL] Room ${this.roomId}: call closed (${reason})`);
    this.listener.closed(this, reason);
  }

  /** Everyone's mic; the cameras SubscriptionPolicy picks for this receiver, the others hidden. */
  private async apply(receiver: Participant): Promise<void> {
    if (this.isClosed || !receiver.receiving || this.participants.get(receiver.userId) !== receiver) return;
    const others = [...this.participants.values()].filter((p) => p !== receiver);
    const cameras = others.filter((p) => p.camera).map((p) => p.userId);
    const plan = SubscriptionPolicy.plan(cameras, receiver.layout, this.speakerId);

    const work: Promise<void>[] = [];
    for (const owner of others) {
      const { microphone, camera } = owner;
      if (microphone) work.push(receiver.subscribe(owner, microphone, this.router));
      if (!camera) continue;
      const video = plan.get(owner.userId);
      work.push(video ? receiver.subscribe(owner, camera, this.router, video) : receiver.hide(camera.id));
    }
    // One failed track (e.g. its producer closed meanwhile) mustn't stop the others.
    const results = await Promise.allSettled(work);
    for (const result of results) {
      if (result.status === "rejected") {
        console.error(`[CALL] Room ${this.roomId}: a track for user ${receiver.userId} failed:`, (result.reason as Error).message);
      }
    }
  }

  private speakerChanged(producer: types.Producer): void {
    const owner = [...this.participants.values()].find((p) => p.microphone?.id === producer.id);
    if (!owner || owner.userId === this.speakerId) return;
    this.speakerId = owner.userId;
    this.broadcast("active-speaker", { userId: owner.userId });
    // The speaker's camera gets a higher priority (and may get high quality).
    void this.refreshAll();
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
}
