import type { types } from "mediasoup";
import type { CallParticipantInfo, SessionEndReason } from "types";
import { SignalingError } from "../errors.js";
import type { RouterPlacement } from "../workers/WorkerPool.js";

/** How a participant reaches its app: the WebSocket session. */
export interface ParticipantLink {
  /** { event, data } to the app. */
  notify(event: string, data: object): void;
  /** Tells the app why (event `reason`), then closes its socket. */
  end(reason: SessionEndReason): void;
}

export type Direction = "send" | "recv";
export type MediaKind = types.MediaKind;

/** What the app needs to create its side of a transport (mediasoup-client createSendTransport). */
export interface TransportParameters {
  id: string;
  iceParameters: types.IceParameters;
  iceCandidates: types.IceCandidate[];
  dtlsParameters: types.DtlsParameters;
}

/**
 * One person in a call: their two transports (send, receive), what they send (at most one mic
 * and one camera) and what they receive (consumers). Closing a transport closes everything on
 * it, so close() leaves nothing of theirs in the router.
 */
export class Participant {
  /** Bandwidth the node starts sending at, before it has an estimate. */
  static readonly INITIAL_OUTGOING_BITRATE = 1_000_000;
  /** Most the node accepts from one sender (mic + camera, no simulcast yet). */
  static readonly MAX_INCOMING_BITRATE = 1_500_000;

  readonly info: CallParticipantInfo;
  private readonly link: ParticipantLink;
  private readonly transports = new Map<Direction, types.WebRtcTransport>();
  /** Directions / kinds being created: a second request while the first is awaited is refused. */
  private readonly pending = new Set<Direction | MediaKind>();
  private readonly producers = new Map<MediaKind, types.Producer>();
  private readonly consumers = new Map<string, types.Consumer>();
  /** Producers already consumed (or being consumed), so none is consumed twice. */
  private readonly consumed = new Set<string>();
  private rtpCapabilities: types.RtpCapabilities | null = null;
  private closed = false;

  constructor(info: CallParticipantInfo, link: ParticipantLink) {
    this.info = info;
    this.link = link;
  }

  get userId(): number {
    return this.info.userId;
  }

  get consumerCount(): number {
    return this.consumers.size;
  }

  /** What this person sends right now. */
  get sending(): types.Producer[] {
    return [...this.producers.values()];
  }

  notify(event: string, data: object): void {
    this.link.notify(event, data);
  }

  end(reason: SessionEndReason): void {
    this.link.end(reason);
  }

  async createTransport(direction: Direction, placement: RouterPlacement): Promise<TransportParameters> {
    if (this.transports.has(direction) || this.pending.has(direction)) {
      throw new SignalingError("NOT_ALLOWED", `You already have a ${direction} transport`);
    }
    this.pending.add(direction);
    try {
      const transport = await placement.router.createWebRtcTransport({
        webRtcServer: placement.webRtcServer,
        enableUdp: true,
        enableTcp: true,
        preferUdp: true,
        initialAvailableOutgoingBitrate: Participant.INITIAL_OUTGOING_BITRATE,
      });
      if (this.closed) {
        transport.close();
        throw new SignalingError("NOT_ALLOWED", "You left the call");
      }
      if (direction === "send") await transport.setMaxIncomingBitrate(Participant.MAX_INCOMING_BITRATE);
      this.transports.set(direction, transport);
      return {
        id: transport.id,
        iceParameters: transport.iceParameters,
        iceCandidates: transport.iceCandidates,
        dtlsParameters: transport.dtlsParameters,
      };
    } finally {
      this.pending.delete(direction);
    }
  }

  async connectTransport(transportId: string, dtlsParameters: types.DtlsParameters): Promise<void> {
    const transport = [...this.transports.values()].find((t) => t.id === transportId);
    if (!transport) throw new SignalingError("NOT_FOUND", "No such transport");
    await transport.connect({ dtlsParameters });
  }

  async produce(kind: MediaKind, rtpParameters: types.RtpParameters): Promise<types.Producer> {
    const transport = this.transports.get("send");
    if (!transport) throw new SignalingError("NOT_ALLOWED", "Create a send transport first");
    if (this.producers.has(kind) || this.pending.has(kind)) {
      throw new SignalingError("NOT_ALLOWED", `You already send ${kind}`);
    }
    this.pending.add(kind);
    try {
      const producer = await transport.produce({ kind, rtpParameters });
      this.producers.set(kind, producer);
      producer.observer.once("close", () => this.producers.delete(kind));
      return producer;
    } finally {
      this.pending.delete(kind);
    }
  }

  /** One of this person's producers. Someone else's id → NOT_FOUND, like a missing one. */
  producer(producerId: string): types.Producer {
    const producer = [...this.producers.values()].find((p) => p.id === producerId);
    if (!producer) throw new SignalingError("NOT_FOUND", "No such producer");
    return producer;
  }

  /** From now on, others' tracks are sent to this person. Needs the receive transport. */
  startReceiving(rtpCapabilities: types.RtpCapabilities): void {
    if (!this.transports.has("recv")) throw new SignalingError("NOT_ALLOWED", "Create a recv transport first");
    if (this.rtpCapabilities) throw new SignalingError("NOT_ALLOWED", "Already receiving");
    this.rtpCapabilities = rtpCapabilities;
  }

  /**
   * Sends `producer` (owner's) to this person: a consumer created paused, announced with
   * consumer-added; the app resumes it when ready (resume-consumer). Does nothing if this person
   * isn't receiving yet, already has it, or can't decode it.
   */
  async consume(owner: Participant, producer: types.Producer, router: types.Router): Promise<void> {
    const transport = this.transports.get("recv");
    const rtpCapabilities = this.rtpCapabilities;
    if (!transport || !rtpCapabilities || this.closed || this.consumed.has(producer.id)) return;
    if (!router.canConsume({ producerId: producer.id, rtpCapabilities })) return;
    this.consumed.add(producer.id);

    let consumer: types.Consumer;
    try {
      consumer = await transport.consume({ producerId: producer.id, rtpCapabilities, paused: true });
    } catch (error) {
      this.consumed.delete(producer.id);
      throw error;
    }
    this.consumers.set(consumer.id, consumer);
    const about = { consumerId: consumer.id, userId: owner.userId, kind: consumer.kind };
    consumer.on("transportclose", () => this.consumers.delete(consumer.id));
    consumer.on("producerclose", () => {
      this.consumers.delete(consumer.id);
      this.consumed.delete(producer.id);
      this.notify("consumer-closed", { consumerId: consumer.id });
    });
    consumer.on("producerpause", () => this.notify("producer-paused", about));
    consumer.on("producerresume", () => this.notify("producer-resumed", about));

    this.notify("consumer-added", {
      id: consumer.id,
      producerId: producer.id,
      userId: owner.userId,
      kind: consumer.kind,
      rtpParameters: consumer.rtpParameters,
      producerPaused: consumer.producerPaused,
    });
  }

  async resumeConsumer(consumerId: string): Promise<void> {
    const consumer = this.consumers.get(consumerId);
    if (!consumer) throw new SignalingError("NOT_FOUND", "No such consumer");
    await consumer.resume();
  }

  /** Closes both transports: their producers and consumers close with them. Safe to repeat. */
  close(): void {
    this.closed = true;
    for (const transport of this.transports.values()) transport.close();
    this.transports.clear();
  }
}
