import type { Device, types } from "mediasoup-client";
import type { JoinCallResult } from "@/features/realtime/protocol";
import { CommandError } from "@/features/realtime/RealtimeClient";
import { EmptyReplySchema, JoinReplySchema, ProduceReplySchema, TransportReplySchema, type JoinReply, type NodeEvent } from "./callProtocol";
import type { CallAction } from "./callReducer";
import { MediaAccessError, type LocalTracks } from "./LocalMedia";
import { SignalingError, type NodeLink, type SocketEnd } from "./SignalingClient";

export interface CallSessionDeps {
  /** join-call over MQTT (RoomSession.joinCall): a single-use ticket and the media node's url. */
  getTicket: () => Promise<JoinCallResult>;
  openMedia: () => Promise<LocalTracks>;
  connect: (url: string) => Promise<NodeLink>;
  /** mediasoup-client's Device, loaded with import() so only people who join download it. */
  createDevice: () => Promise<Device>;
}

/** The camera in 3 qualities (~180p / 360p / 720p); the node sends each person the one their screen needs. */
const SIMULCAST: types.RtpEncodingParameters[] = [
  { scaleResolutionDownBy: 4, maxBitrate: 150_000 },
  { scaleResolutionDownBy: 2, maxBitrate: 500_000 },
  { scaleResolutionDownBy: 1, maxBitrate: 1_500_000 },
];

/** Refusals that a fresh ticket fixes (apps/media-service Session.join). */
const RETRY_WITH_NEW_TICKET = new Set(["TICKET_INVALID", "WRONG_NODE", "TEMPORARY_FAILURE"]);

export const JOIN_FAILED = "Couldn't join the call. Check your connection, then try again.";

/** Why the node closed the socket, for people. */
const END_NOTICES: Record<SocketEnd, string | null> = {
  left: null,
  "node-stopping": "The call server is restarting. Join again in a moment.",
  "join-timeout": JOIN_FAILED,
  "join-refused": JOIN_FAILED,
  replaced: "You joined this call somewhere else, in another tab or on another device.",
  "call-failed": "The call stopped because of a problem on the call server. Join again to continue.",
  removed: "You're no longer a member of this room, so you left the call.",
  lost: "Your connection to the call was lost. Join again to continue.",
};

/**
 * One attempt at being on a room's call, outside React. Single use: "Join again" makes a new one.
 *   start → camera/mic → join-call ticket → node socket → join → load device
 *         → send + receive transports → produce mic and camera → start-receiving → set-layout
 *   events (people, tracks, speaker) → dispatch, one at a time and in order
 *   leave / stop / the node ends it → close everything once, dispatch "ended"
 * The camera and mic come first: the ticket lasts 60 s and the permission prompt can take longer.
 */
export class CallSession {
  private link: NodeLink | null = null;
  private local: LocalTracks = { audio: null, video: null };
  private sendTransport: types.Transport | null = null;
  private recvTransport: types.Transport | null = null;
  private readonly producers = new Map<"audio" | "video", types.Producer>();
  private readonly consumers = new Map<string, types.Consumer>();
  private readonly others = new Set<number>();
  /** Events are handled one after another: consumer-closed must not overtake its consumer-added. */
  private events: Promise<void> = Promise.resolve();
  private receiving = false;
  private ended = false;
  /** Set by the node's last word (replaced, removed, ...), read when the socket closes. */
  private endNotice: string | null = null;

  constructor(
    private readonly dispatch: (action: CallAction) => void,
    private readonly deps: CallSessionDeps,
  ) {}

  async start(): Promise<void> {
    this.emit({ type: "joining" });
    try {
      const local = await this.deps.openMedia();
      if (this.ended) return this.stopTracks(local);
      this.local = local;
      this.emit({ type: "local-media", audio: local.audio, video: local.video });

      const reply = await this.joinNode();
      if (this.ended) return;
      for (const person of reply.participants) this.others.add(person.userId);
      this.emit({ type: "joined", reply });
      await this.setUpMedia(reply);
    } catch (error) {
      if (!this.ended) console.error("[call]", error);
      this.end(this.describe(error));
    }
  }

  /** Turns the mic (audio) or camera (video) on or off for everyone. */
  async setSending(kind: "audio" | "video", on: boolean): Promise<void> {
    const producer = this.producers.get(kind);
    if (!producer || this.ended || producer.paused === !on) return;
    // Locally first, so it stops at once; then the node, so the others see "mic off".
    if (on) producer.resume();
    else producer.pause();
    this.emit({ type: "sending", kind, on });
    const method = on ? "resume-producer" : "pause-producer";
    await this.link?.request(method, { producerId: producer.id }, EmptyReplySchema);
  }

  /** "Leave call": tells the node (best effort), then closes everything. */
  leave(): void {
    if (this.ended) return;
    void this.link?.request("leave", {}, EmptyReplySchema).catch(() => undefined);
    this.end(null);
  }

  /** The page went away: close everything. */
  stop(): void {
    this.end(null);
  }

  /** join-call, then join on the node. A refusal a new ticket can fix is retried once. */
  private async joinNode(): Promise<JoinReply> {
    for (let attempt = 1; ; attempt++) {
      const { ticket, node } = await this.deps.getTicket();
      if (this.ended) throw new SignalingError("CLOSED", "Stopped");
      const link = await this.deps.connect(node.url);
      if (this.ended) {
        link.close();
        throw new SignalingError("CLOSED", "Stopped");
      }
      this.attach(link);
      try {
        return await link.request("join", { ticket }, JoinReplySchema);
      } catch (error) {
        if (attempt > 1 || !(error instanceof SignalingError) || !RETRY_WITH_NEW_TICKET.has(error.code)) throw error;
        // The node closes a refused socket itself; forget it first so that close isn't "the call ended".
        this.link = null;
        link.close();
      }
    }
  }

  private attach(link: NodeLink): void {
    this.link = link;
    link.onEvent((event) => {
      this.noteEnding(event);
      this.events = this.events.then(() => this.onEvent(event)).catch((error: unknown) => console.error("[call] event", error));
    });
    link.onClose((end) => {
      if (link === this.link) this.end(this.endNotice ?? END_NOTICES[end]);
    });
  }

  private async setUpMedia(reply: JoinReply): Promise<void> {
    const link = this.requireLink();
    const device = await this.deps.createDevice();
    await device.load({ routerRtpCapabilities: reply.routerRtpCapabilities });

    const send = device.createSendTransport(await link.request("create-transport", { direction: "send" }, TransportReplySchema));
    this.sendTransport = send;
    this.wire(send);
    send.on("produce", ({ kind, rtpParameters }, callback, errback) => {
      link.request("produce", { kind, rtpParameters }, ProduceReplySchema).then(callback, errback);
    });

    const recv = device.createRecvTransport(await link.request("create-transport", { direction: "recv" }, TransportReplySchema));
    this.recvTransport = recv;
    this.wire(recv);
    if (this.ended) return;

    if (this.local.audio) this.producers.set("audio", await send.produce({ track: this.local.audio }));
    if (this.local.video) {
      this.producers.set(
        "video",
        await send.produce({ track: this.local.video, encodings: SIMULCAST, codecOptions: { videoGoogleStartBitrate: 1000 } }),
      );
    }
    await link.request("start-receiving", { rtpCapabilities: device.rtpCapabilities }, EmptyReplySchema);
    this.receiving = true;
    this.sendLayout();
  }

  /** DTLS for a transport (mediasoup-client asks once, on first use); a transport that can't connect ends the call. */
  private wire(transport: types.Transport): void {
    transport.on("connect", ({ dtlsParameters }, callback, errback) => {
      this.requireLink()
        .request("connect-transport", { transportId: transport.id, dtlsParameters }, EmptyReplySchema)
        .then(() => callback(), errback);
    });
    transport.on("connectionstatechange", (state) => {
      if (state === "failed") {
        this.end("Couldn't connect the call's audio and video. Check your network, then join again.");
      }
    });
  }

  /** The node's last word before it closes the socket. Read synchronously: the close follows at once. */
  private noteEnding(event: NodeEvent): void {
    if (event.event === "removed") {
      this.endNotice =
        event.data.reason === "room-deleted" ? "The room was deleted, so the call ended." : END_NOTICES.removed;
    } else if (event.event === "replaced" || event.event === "call-failed" || event.event === "node-stopping") {
      this.endNotice = END_NOTICES[event.event];
    }
  }

  private async onEvent(event: NodeEvent): Promise<void> {
    if (this.ended) return;
    switch (event.event) {
      case "participant-joined":
        this.others.add(event.data.userId);
        this.emit({ type: "person-joined", person: event.data });
        this.sendLayout();
        return;
      case "participant-left":
        this.others.delete(event.data.userId);
        this.emit({ type: "person-left", userId: event.data.userId });
        this.sendLayout();
        return;
      case "consumer-added": {
        const { id, producerId, kind, rtpParameters, userId, producerPaused } = event.data;
        if (!this.recvTransport) return;
        const consumer = await this.recvTransport.consume({ id, producerId, kind, rtpParameters });
        this.consumers.set(consumer.id, consumer);
        this.emit({ type: "track-added", userId, kind, consumerId: consumer.id, track: consumer.track, paused: producerPaused });
        // Consumers start paused on the node: it sends nothing until this side is ready.
        await this.requireLink().request("resume-consumer", { consumerId: consumer.id }, EmptyReplySchema);
        return;
      }
      case "consumer-closed":
        this.consumers.get(event.data.consumerId)?.close();
        this.consumers.delete(event.data.consumerId);
        this.emit({ type: "track-removed", consumerId: event.data.consumerId });
        return;
      case "producer-paused":
      case "producer-resumed":
        this.emit({ type: "track-paused", consumerId: event.data.consumerId, paused: event.event === "producer-paused" });
        return;
      case "active-speaker":
        this.emit({ type: "speaker", userId: event.data.userId });
        return;
      // Quality changes need nothing on screen; the ending events are read in noteEnding.
      case "consumer-layers-changed":
      case "removed":
      case "replaced":
      case "call-failed":
      case "node-stopping":
        return;
    }
  }

  /**
   * Tells the node how big each person's tile is, so it sends a matching quality:
   * one other person fills the stage (large), up to four share it (medium), more are small.
   */
  private sendLayout(): void {
    if (!this.receiving || !this.link) return;
    const size = CallSession.tileSize(this.others.size);
    // The node takes at most 15 tiles; a call has at most 16 people, so 15 others.
    const tiles = [...this.others].slice(0, 15).map((userId) => ({ userId, size, pinned: false }));
    this.link.request("set-layout", { tiles }, EmptyReplySchema).catch((error: unknown) => console.warn("[call] set-layout", error));
  }

  static tileSize(others: number): "large" | "medium" | "small" {
    if (others <= 1) return "large";
    return others <= 4 ? "medium" : "small";
  }

  private requireLink(): NodeLink {
    if (!this.link) throw new SignalingError("CLOSED", "Not connected to the call server");
    return this.link;
  }

  private emit(action: CallAction): void {
    if (!this.ended) this.dispatch(action);
  }

  /** Closes everything, once: socket, transports (their producers and consumers with them), camera and mic. */
  private end(notice: string | null): void {
    if (this.ended) return;
    this.dispatch({ type: "ended", notice });
    this.ended = true;
    const link = this.link;
    this.link = null;
    link?.close();
    this.sendTransport?.close();
    this.recvTransport?.close();
    this.producers.clear();
    this.consumers.clear();
    this.stopTracks(this.local);
  }

  /** Stopping the tracks turns the camera light off. */
  private stopTracks(tracks: LocalTracks): void {
    tracks.audio?.stop();
    tracks.video?.stop();
  }

  private describe(error: unknown): string {
    if (error instanceof MediaAccessError) return error.message;
    if (error instanceof CommandError) {
      if (error.code === "MEDIA_UNAVAILABLE") return "No call server is free right now. Try again in a minute.";
      if (error.code === "ROOM_NOT_FOUND") return "This room was deleted, or you're no longer a member.";
    }
    if (error instanceof SignalingError && error.code === "CALL_FULL") return "This call is full. Try again when someone leaves.";
    if (error instanceof Error && error.name === "UnsupportedError") {
      return "This browser can't make calls. Use a recent Chrome, Edge, Firefox or Safari.";
    }
    // Closed by the node mid-join: its reason (replaced, node-stopping, ...) beats a generic one.
    return this.endNotice ?? JOIN_FAILED;
  }
}
