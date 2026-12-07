import type { types } from "mediasoup";
import type { CallParticipantInfo, LayoutTile, SessionEndReason } from "types";
import { SignalingError } from "../errors.js";
import { SubscriptionPolicy, type VideoPlan } from "../subscriptions/SubscriptionPolicy.js";
import type { RouterPlacement } from "../workers/WorkerPool.js";

/** How a participant reaches its app: the WebSocket session. */
export interface ParticipantLink {
  /** { event, data } to the app. */
  notify(event: string, data: object): void;
  /** Tells the app why (event `reason`, with `data`), then closes its socket. */
  end(reason: SessionEndReason, data?: object): void;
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

/** Something this person receives (someone else's mic or camera), and what decides whether it runs. */
interface Subscription {
  consumer: types.Consumer;
  /** The app sent resume-consumer: its side is ready. */
  appReady: boolean;
  /** The policy wants it sent (audio: always). */
  shown: boolean;
  /** Closes a hidden camera after SubscriptionPolicy.HIDDEN_CLOSE_MS. */
  hiddenTimer: NodeJS.Timeout | null;
}

/**
 * One person in a call: their two transports (send, receive), what they send (at most one mic
 * and one camera) and what they receive. Closing a transport closes everything on it, so close()
 * leaves nothing of theirs in the router.
 *
 * A received track runs only while the app is ready (resume-consumer) AND it is shown (audio:
 * always; cameras: the policy). Changes to what this person receives run one at a time, in order
 * (enqueue), so a set-layout and a resume-consumer can't interleave.
 */
export class Participant {
  /** Bandwidth the node starts sending at, before it has an estimate. */
  static readonly INITIAL_OUTGOING_BITRATE = 1_000_000;
  /** Most the node accepts from one sender: mic + a camera in 3 simulcast layers (~2.2 Mbps). */
  static readonly MAX_INCOMING_BITRATE = 3_000_000;

  readonly info: CallParticipantInfo;
  private readonly link: ParticipantLink;
  private readonly transports = new Map<Direction, types.WebRtcTransport>();
  /** Directions / kinds being created: a second request while the first is awaited is refused. */
  private readonly pending = new Set<Direction | MediaKind>();
  private readonly producers = new Map<MediaKind, types.Producer>();
  /** By producer id: at most one subscription per producer. */
  private readonly subscriptions = new Map<string, Subscription>();
  private rtpCapabilities: types.RtpCapabilities | null = null;
  /** What the app shows; null until its first set-layout. */
  private tiles: LayoutTile[] | null = null;
  private work: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(info: CallParticipantInfo, link: ParticipantLink) {
    this.info = info;
    this.link = link;
  }

  get userId(): number {
    return this.info.userId;
  }

  get consumerCount(): number {
    return this.subscriptions.size;
  }

  get microphone(): types.Producer | undefined {
    return this.producers.get("audio");
  }

  get camera(): types.Producer | undefined {
    return this.producers.get("video");
  }

  get layout(): LayoutTile[] | null {
    return this.tiles;
  }

  set layout(tiles: LayoutTile[]) {
    this.tiles = tiles;
  }

  /** Can receive others' tracks (start-receiving done, still in the call). */
  get receiving(): boolean {
    return !this.closed && this.rtpCapabilities !== null;
  }

  notify(event: string, data: object): void {
    this.link.notify(event, data);
  }

  end(reason: SessionEndReason, data?: object): void {
    this.link.end(reason, data);
  }

  /** Runs `task` after every earlier one. Its error goes to the caller; the queue goes on. */
  enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.work.then(task);
    this.work = next.catch(() => undefined);
    return next;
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
   * Run inside enqueue. Makes sure this person receives `producer` (owner's); `video` = how
   * (layer ceiling, priority), absent for audio. A new consumer is created paused and announced
   * with consumer-added; it runs once the app sends resume-consumer. Does nothing if this person
   * isn't receiving or can't decode it.
   */
  async subscribe(owner: Participant, producer: types.Producer, router: types.Router, video?: VideoPlan): Promise<void> {
    const existing = this.subscriptions.get(producer.id);
    if (existing) {
      if (video) await this.show(existing, video);
      return;
    }
    const transport = this.transports.get("recv");
    const rtpCapabilities = this.rtpCapabilities;
    if (!transport || !rtpCapabilities || this.closed || producer.closed) return;
    if (!router.canConsume({ producerId: producer.id, rtpCapabilities })) return;

    const consumer = await transport.consume({
      producerId: producer.id,
      rtpCapabilities,
      paused: true,
      ...(video ? { preferredLayers: { spatialLayer: video.spatialLayer } } : {}),
    });
    if (video) await consumer.setPriority(video.priority);
    const subscription: Subscription = { consumer, appReady: false, shown: true, hiddenTimer: null };
    this.subscriptions.set(producer.id, subscription);

    const about = { consumerId: consumer.id, userId: owner.userId, kind: consumer.kind };
    consumer.on("transportclose", () => this.forget(producer.id, subscription));
    consumer.on("producerclose", () => {
      this.forget(producer.id, subscription);
      this.notify("consumer-closed", { consumerId: consumer.id });
    });
    consumer.on("producerpause", () => this.notify("producer-paused", about));
    consumer.on("producerresume", () => this.notify("producer-resumed", about));
    consumer.on("layerschange", (layers) =>
      this.notify("consumer-layers-changed", { consumerId: consumer.id, spatialLayer: layers?.spatialLayer ?? null })
    );

    this.notify("consumer-added", {
      id: consumer.id,
      producerId: producer.id,
      userId: owner.userId,
      kind: consumer.kind,
      rtpParameters: consumer.rtpParameters,
      producerPaused: consumer.producerPaused,
    });
  }

  /**
   * Run inside enqueue. Stops sending `producerId` (a camera the policy hides): paused at once,
   * closed (consumer-closed) after HIDDEN_CLOSE_MS unless shown again before.
   */
  async hide(producerId: string): Promise<void> {
    const subscription = this.subscriptions.get(producerId);
    if (!subscription?.shown) return;
    subscription.shown = false;
    await this.applyPaused(subscription);
    subscription.hiddenTimer = setTimeout(() => {
      void this.enqueue(async () => {
        if (this.subscriptions.get(producerId) !== subscription || subscription.shown) return;
        this.forget(producerId, subscription);
        subscription.consumer.close();
        this.notify("consumer-closed", { consumerId: subscription.consumer.id });
      });
    }, SubscriptionPolicy.HIDDEN_CLOSE_MS);
  }

  /** The app is ready to play this consumer. */
  async resumeConsumer(consumerId: string): Promise<void> {
    await this.enqueue(async () => {
      const subscription = [...this.subscriptions.values()].find((s) => s.consumer.id === consumerId);
      if (!subscription) throw new SignalingError("NOT_FOUND", "No such consumer");
      subscription.appReady = true;
      await this.applyPaused(subscription);
    });
  }

  /** Closes both transports: their producers and consumers close with them. Safe to repeat. */
  close(): void {
    this.closed = true;
    for (const subscription of this.subscriptions.values()) {
      if (subscription.hiddenTimer) clearTimeout(subscription.hiddenTimer);
    }
    for (const transport of this.transports.values()) transport.close();
    this.transports.clear();
  }

  /** A hidden camera shown again, or a new layer / priority for a shown one. */
  private async show(subscription: Subscription, video: VideoPlan): Promise<void> {
    const { consumer } = subscription;
    if (subscription.hiddenTimer) clearTimeout(subscription.hiddenTimer);
    subscription.hiddenTimer = null;
    subscription.shown = true;
    // Only simulcast consumers have layers to choose from.
    if (consumer.type === "simulcast" && consumer.preferredLayers?.spatialLayer !== video.spatialLayer) {
      await consumer.setPreferredLayers({ spatialLayer: video.spatialLayer });
    }
    if (consumer.priority !== video.priority) await consumer.setPriority(video.priority);
    await this.applyPaused(subscription);
  }

  /** Runs the consumer only when the app is ready and it is shown. */
  private async applyPaused(subscription: Subscription): Promise<void> {
    const { consumer } = subscription;
    if (consumer.closed) return;
    const run = subscription.appReady && subscription.shown;
    if (run && consumer.paused) await consumer.resume();
    else if (!run && !consumer.paused) await consumer.pause();
  }

  private forget(producerId: string, subscription: Subscription): void {
    if (subscription.hiddenTimer) clearTimeout(subscription.hiddenTimer);
    if (this.subscriptions.get(producerId) === subscription) this.subscriptions.delete(producerId);
  }
}
