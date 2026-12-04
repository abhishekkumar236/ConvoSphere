import { createWorker } from "mediasoup";
import type { types } from "mediasoup";

export interface WorkerPoolSettings {
  /** How many workers: one per CPU core in production. */
  count: number;
  /** Worker i listens on portBase + i, UDP and TCP. */
  portBase: number;
  /** The address apps send media to (put into ICE candidates). */
  announcedAddress: string;
}

/** One worker and the WebRtcServer that gives all its transports one UDP and one TCP port. */
interface WorkerSlot {
  worker: types.Worker;
  webRtcServer: types.WebRtcServer;
  port: number;
  /** Routers (= calls) on this worker right now. */
  routers: number;
}

/** A call's router, and the WebRtcServer its transports must use (the one of the same worker). */
export interface RouterPlacement {
  router: types.Router;
  webRtcServer: types.WebRtcServer;
}

/**
 * The node's mediasoup workers. A worker is a C++ subprocess doing the packet work on one core;
 * if it dies, everything on it (routers, transports, …) is gone.
 *   start()      → `count` workers, worker i listening on portBase + i (UDP and TCP)
 *   worker dies  → logged and replaced on the same port
 *   3 deaths within 60 s → onFatal(): something is wrong with the machine, so the process should
 *                  exit and be restarted rather than keep replacing workers
 *   close()      → every worker closed (an intentional close doesn't count as a death)
 *   createRouter → a router on the worker with the fewest routers
 */
export class WorkerPool {
  static readonly MAX_DEATHS = 3;
  static readonly DEATH_WINDOW_MS = 60_000;

  private readonly settings: WorkerPoolSettings;
  private readonly onFatal: (error: Error) => void;
  /** Index = worker number. null while a dead worker is being replaced. */
  private readonly slots: (WorkerSlot | null)[] = [];
  /** When workers died, to spot a crash loop. */
  private deaths: number[] = [];
  private closing = false;

  constructor(settings: WorkerPoolSettings, onFatal: (error: Error) => void) {
    this.settings = settings;
    this.onFatal = onFatal;
  }

  async start(): Promise<void> {
    for (let index = 0; index < this.settings.count; index++) {
      this.slots[index] = await this.createSlot(index);
    }
  }

  /** Workers running right now. */
  get aliveCount(): number {
    return this.slots.filter((slot) => slot !== null).length;
  }

  /** The listening port of each worker, for logs: [40000, 40001]. */
  get ports(): number[] {
    return this.slots.flatMap((slot) => (slot ? [slot.port] : []));
  }

  /** Throws if no worker is alive (all being replaced). */
  async createRouter(mediaCodecs: types.RouterRtpCodecCapability[]): Promise<RouterPlacement> {
    let slot: WorkerSlot | null = null;
    for (const candidate of this.slots) {
      if (candidate && (!slot || candidate.routers < slot.routers)) slot = candidate;
    }
    if (!slot) throw new Error("No mediasoup worker is alive");

    const router = await slot.worker.createRouter({ mediaCodecs });
    const owner = slot;
    owner.routers++;
    router.observer.once("close", () => owner.routers--);
    return { router, webRtcServer: owner.webRtcServer };
  }

  close(): void {
    this.closing = true;
    for (const slot of this.slots) slot?.worker.close();
  }

  private async createSlot(index: number): Promise<WorkerSlot> {
    const port = this.settings.portBase + index;
    const worker = await createWorker({ logLevel: "warn" });
    worker.on("died", (error) => void this.replace(index, worker.pid, error));

    try {
      const listen = { ip: "0.0.0.0", announcedAddress: this.settings.announcedAddress, port };
      const webRtcServer = await worker.createWebRtcServer({
        listenInfos: [
          { protocol: "udp", ...listen },
          { protocol: "tcp", ...listen },
        ],
      });
      console.info(`[WORKERS] Worker ${index} (pid ${worker.pid}) listening on ${port} udp+tcp`);
      return { worker, webRtcServer, port, routers: 0 };
    } catch (error) {
      // e.g. the port is taken: don't leave a worker running without its server.
      worker.close();
      throw error;
    }
  }

  private async replace(index: number, pid: number, error: Error): Promise<void> {
    if (this.closing) return;
    console.error(`[WORKERS] Worker ${index} (pid ${pid}) died:`, error.message);
    this.slots[index] = null;

    const now = Date.now();
    this.deaths = [...this.deaths.filter((at) => now - at < WorkerPool.DEATH_WINDOW_MS), now];
    if (this.deaths.length >= WorkerPool.MAX_DEATHS) {
      this.onFatal(new Error(`${this.deaths.length} workers died within ${WorkerPool.DEATH_WINDOW_MS / 1000} s`));
      return;
    }

    try {
      this.slots[index] = await this.createSlot(index);
    } catch (replaceError) {
      this.onFatal(new Error(`Worker ${index} could not be replaced`, { cause: replaceError }));
    }
  }
}
