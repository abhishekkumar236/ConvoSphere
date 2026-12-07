import type { CallPlacement } from "helpers";
import type { CallParticipantInfo } from "types";
import { SignalingError } from "../errors.js";
import type { CallEvents } from "../node/CallEvents.js";
import type { WorkerPool } from "../workers/WorkerPool.js";
import { Call, type CallCloseReason, type CallListener } from "./Call.js";

/**
 * The calls this node hosts, one per room.
 *   open(7)    → room 7's call, created on the least busy worker if there is none; two opens at
 *                the same time share one creation; call-started
 *   join/leave → call:{roomId}.participants updated; call-joined / call-left
 *   every 30 s → call:{roomId} renewed in Redis for each call (expires 120 s after the last renewal)
 *   call ends  → call:{roomId} deleted, if it still names this node; call-ended
 * Redis and the events only follow the calls: a failure is logged, the call goes on.
 */
export class CallRegistry implements CallListener {
  static readonly KEEP_ALIVE_MS = 30_000;

  private readonly workers: WorkerPool;
  private readonly placement: CallPlacement;
  private readonly nodeId: string;
  private readonly events: CallEvents;
  private readonly calls = new Map<number, Call>();
  private readonly opening = new Map<number, Promise<Call>>();
  /** Releases in flight, so a shutdown can wait for them. */
  private readonly releasing = new Set<Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private keepAliveFailing = false;
  /** Set by closeAll: no new calls while the node stops. */
  private stopping = false;

  constructor(workers: WorkerPool, placement: CallPlacement, nodeId: string, events: CallEvents) {
    this.workers = workers;
    this.placement = placement;
    this.nodeId = nodeId;
    this.events = events;
  }

  get count(): number {
    return this.calls.size;
  }

  /** The calls running now. */
  get all(): Call[] {
    return [...this.calls.values()];
  }

  get consumerCount(): number {
    let count = 0;
    for (const call of this.calls.values()) count += call.consumerCount;
    return count;
  }

  start(): void {
    this.timer = setInterval(() => void this.keepAlive(), CallRegistry.KEEP_ALIVE_MS);
  }

  /** `startedAt`: from call:{roomId}, used if the call is created now. */
  async open(roomId: number, startedAt: string): Promise<Call> {
    if (this.stopping) throw new SignalingError("WRONG_NODE", "This server is stopping: send join-call again");
    const existing = this.calls.get(roomId);
    if (existing && !existing.closed) return existing;

    let pending = this.opening.get(roomId);
    if (!pending) {
      pending = this.create(roomId, startedAt).finally(() => this.opening.delete(roomId));
      this.opening.set(roomId, pending);
    }
    return pending;
  }

  /**
   * Ends every call (node stopping) and waits for their claims to be released. The calls are
   * closed synchronously, before this returns its promise (see Service.deinit for why).
   */
  async closeAll(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const call of [...this.calls.values()]) call.close("node-stopping");
    await Promise.allSettled([...this.releasing]);
  }

  joined(call: Call, who: CallParticipantInfo): void {
    this.countParticipants(call);
    this.events.send({
      event: "call-joined",
      roomId: call.roomId,
      user: { id: who.userId, username: who.username },
      participants: call.size,
    });
  }

  left(call: Call, userId: number): void {
    this.countParticipants(call);
    this.events.send({ event: "call-left", roomId: call.roomId, user: { id: userId }, participants: call.size });
  }

  closed(call: Call, reason: CallCloseReason): void {
    if (this.calls.get(call.roomId) === call) this.calls.delete(call.roomId);
    this.events.send({ event: "call-ended", roomId: call.roomId, reason });
    const release = this.placement
      .release(call.roomId, this.nodeId)
      .then(() => undefined)
      .catch((error: unknown) => {
        // It expires on its own within 120 s; until then join-call sends people here and
        // this node opens a new call for them.
        console.error(`[CALL] Room ${call.roomId}: could not release call:${call.roomId} (${reason}):`, (error as Error).message);
      })
      .finally(() => this.releasing.delete(release));
    this.releasing.add(release);
  }

  private async create(roomId: number, startedAt: string): Promise<Call> {
    const placement = await this.workers.createRouter(Call.MEDIA_CODECS);
    const call = await Call.create(roomId, startedAt, placement, this);
    this.calls.set(roomId, call);
    console.info(`[CALL] Room ${roomId}: call started`);
    this.events.send({ event: "call-started", roomId, startedAt });
    return call;
  }

  /** call:{roomId}.participants = the call's size now (enter-room reports it). */
  private countParticipants(call: Call): void {
    this.placement.setParticipants(call.roomId, this.nodeId, call.size).catch((error: unknown) => {
      // Corrected by the next join or leave; enter-room shows the old count until then.
      console.error(`[CALL] Room ${call.roomId}: could not update the participant count:`, (error as Error).message);
    });
  }

  private async keepAlive(): Promise<void> {
    try {
      for (const call of this.calls.values()) {
        const owned = await this.placement.keepAlive(call.roomId, this.nodeId);
        // Only after Redis lost the claim for > 120 s: the next join-call may go to another node.
        if (!owned) console.warn(`[CALL] Room ${call.roomId}: call:${call.roomId} no longer names this node`);
      }
      if (this.keepAliveFailing) console.info("[CALL] Renewing call claims again");
      this.keepAliveFailing = false;
    } catch (error) {
      if (!this.keepAliveFailing) console.error("[CALL] Could not renew call claims:", (error as Error).message);
      this.keepAliveFailing = true;
    }
  }
}
