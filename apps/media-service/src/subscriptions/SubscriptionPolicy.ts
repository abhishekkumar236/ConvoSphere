import type { LayoutTile, TileSize } from "types";

/** How one camera is sent to one receiver. */
export interface VideoPlan {
  /** Highest simulcast layer to send: 0 ≈ 180p, 1 ≈ 360p, 2 ≈ 720p. A ceiling: mediasoup goes lower when bandwidth is short. */
  spatialLayer: number;
  /** Bandwidth goes to higher priorities first (mediasoup consumer priority, 1–255). */
  priority: number;
}

/**
 * Which cameras one receiver gets, and how (docs/media-service-plan.md, "Subscriptions").
 * The app reports what it shows (set-layout); this decides what is sent, within the limits:
 *   - only cameras with a tile; before the first set-layout, the first 9 cameras (join order), small
 *   - at most 9 cameras, pinned tiles first, then in the app's order
 *   - size → layer: small 0, medium 1, large 2; at most 2 at layer 2 (pinned, then the active
 *     speaker, then the app's order), the other large tiles get layer 1
 *   - priority: pinned 3, active speaker 2, others 1
 * Audio isn't decided here: everyone's audio is always sent.
 *   plan([43, 44, 45], [{ userId: 44, size: "large", pinned: true }, { userId: 45, size: "small", pinned: false }], 45)
 *   → 44 → { spatialLayer: 2, priority: 3 }, 45 → { spatialLayer: 0, priority: 2 }   (43 hidden)
 */
export class SubscriptionPolicy {
  static readonly MAX_VIDEOS = 9;
  static readonly MAX_HIGH = 2;
  static readonly LAYER: Readonly<Record<TileSize, number>> = { small: 0, medium: 1, large: 2 };
  static readonly PRIORITY = { pinned: 3, speaker: 2, other: 1 } as const;
  /** A hidden camera's consumer is paused at once and closed after this long (scrolling back is instant meanwhile). */
  static readonly HIDDEN_CLOSE_MS = 30_000;

  /**
   * cameras: owners with a camera, in join order. layout: null before the first set-layout.
   * Returns the cameras to send, by owner id; the others are hidden.
   */
  static plan(cameras: number[], layout: LayoutTile[] | null, speakerId: number | null): Map<number, VideoPlan> {
    const available = new Set(cameras);
    const tiles: LayoutTile[] =
      layout === null
        ? cameras.map((userId) => ({ userId, size: "small", pinned: false }))
        : SubscriptionPolicy.unique(layout).filter((tile) => available.has(tile.userId));

    // sort() is stable: within pinned and within unpinned, the app's order is kept.
    const shown = [...tiles].sort((a, b) => Number(b.pinned) - Number(a.pinned)).slice(0, SubscriptionPolicy.MAX_VIDEOS);
    const rank = (tile: LayoutTile): number => (tile.pinned ? 0 : tile.userId === speakerId ? 1 : 2);
    const high = new Set(
      shown
        .filter((tile) => tile.size === "large")
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, SubscriptionPolicy.MAX_HIGH)
        .map((tile) => tile.userId)
    );

    const plan = new Map<number, VideoPlan>();
    for (const tile of shown) {
      const spatialLayer = tile.size === "large" && !high.has(tile.userId) ? 1 : SubscriptionPolicy.LAYER[tile.size];
      const priority = tile.pinned
        ? SubscriptionPolicy.PRIORITY.pinned
        : tile.userId === speakerId
          ? SubscriptionPolicy.PRIORITY.speaker
          : SubscriptionPolicy.PRIORITY.other;
      plan.set(tile.userId, { spatialLayer, priority });
    }
    return plan;
  }

  /** The first tile of each user (an app bug could list someone twice). */
  private static unique(layout: LayoutTile[]): LayoutTile[] {
    const seen = new Set<number>();
    return layout.filter((tile) => !seen.has(tile.userId) && seen.add(tile.userId));
  }
}
