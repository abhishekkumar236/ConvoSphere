import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import { Session, type SessionDeps } from "./Session.js";

/**
 * The node's signaling endpoint: ws://<host>:<port>/ws (wss:// through the ingress later).
 * Plain HTTP requests get 404. Messages over 64 KB close the socket (ws: code 1009).
 * Every 15 s each socket is pinged; one that didn't answer the previous ping is dropped, which
 * also takes its user out of the call.
 */
export class SignalingServer {
  static readonly PATH = "/ws";
  static readonly MAX_MESSAGE_BYTES = 64 * 1024;
  static readonly PING_INTERVAL_MS = 15_000;
  static readonly CLOSE_GRACE_MS = 500;

  private readonly port: number;
  private readonly http: Server;
  private readonly wss: WebSocketServer;
  private readonly sessions = new Set<Session>();
  private timer: NodeJS.Timeout | null = null;

  constructor(port: number, deps: SessionDeps) {
    this.port = port;
    this.http = createServer((_request, response) => {
      response.writeHead(404).end();
    });
    this.wss = new WebSocketServer({
      server: this.http,
      path: SignalingServer.PATH,
      maxPayload: SignalingServer.MAX_MESSAGE_BYTES,
    });
    this.wss.on("connection", (socket) => {
      const session = new Session(socket, deps);
      this.sessions.add(session);
      socket.once("close", () => this.sessions.delete(session));
    });
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(this.port, () => resolve());
    });
    this.timer = setInterval(() => {
      for (const session of this.sessions) session.checkAlive();
    }, SignalingServer.PING_INTERVAL_MS);
  }

  /** Ends every session (node-stopping) and stops listening. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    for (const session of this.sessions) session.end("node-stopping");
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    // Half a second for the close frames to go out, then cut whatever is left (an app that
    // doesn't answer the close would otherwise hold the shutdown for ws's 30 s close timeout).
    await new Promise((resolve) => setTimeout(resolve, SignalingServer.CLOSE_GRACE_MS));
    this.http.closeAllConnections();
    await new Promise<void>((resolve) => this.http.close(() => resolve()));
  }
}
