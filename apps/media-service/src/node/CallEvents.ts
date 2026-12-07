import type { CallEvent } from "types";

export type Publish = (exchange: string, routingKey: string, payload: object) => Promise<void>;

/**
 * Tells everyone in a room about its call: published to amq.topic "rooms.7.events", which apps
 * subscribed to MQTT rooms/7/events receive (next to room-service's RoomEvents).
 * Never blocks or fails a call: a publish that fails (RabbitMQ down) is logged and dropped; apps
 * read the call's state from the enter-room reply after reconnecting.
 */
export class CallEvents {
  private readonly publish: Publish;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(publish: Publish) {
    this.publish = publish;
  }

  send(event: CallEvent): void {
    const sent = this.publish("amq.topic", `rooms.${event.roomId}.events`, event)
      .catch((error: unknown) => {
        console.error(`[EVENTS] Room ${event.roomId}: ${event.event} not published:`, (error as Error).message);
      })
      .finally(() => this.inFlight.delete(sent));
    this.inFlight.add(sent);
  }

  /** Waits for the publishes in progress (at shutdown, before disconnecting). */
  async flush(): Promise<void> {
    await Promise.allSettled([...this.inFlight]);
  }
}
