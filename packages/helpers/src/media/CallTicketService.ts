import { createPrivateKey, createPublicKey, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import { CallTicketPayloadSchema, type CallTicketPayload } from "types";

/** What the signer fills in; the service adds jti and exp. */
export type CallTicketClaims = Omit<CallTicketPayload, "jti" | "exp">;

/**
 * Call tickets: room-service signs one on join-call, the media node checks it when the app
 * opens the WebSocket. Ed25519: only the private key (room-service) can sign; nodes hold the
 * public key, so a broken-into node can check tickets but not forge them.
 *   ticket = base64url(payload JSON) + "." + base64url(signature of the first part)
 * Keys are base64 DER on one line (private: PKCS#8, public: SPKI), so they fit in .env.
 * The payload is readable, not secret. Single use (jti) is the node's job: it keeps used ids.
 */
export class CallTicketService {
  /** Long enough to open a WebSocket; a stolen ticket is useless soon after. */
  static readonly TTL_SECONDS = 60;
  /** Bigger input is refused before any parsing. A real ticket is about 350 characters. */
  private static readonly MAX_LENGTH = 2048;

  private readonly publicKey: KeyObject;
  private readonly privateKey: KeyObject | null;

  private constructor(publicKey: KeyObject, privateKey: KeyObject | null) {
    this.publicKey = publicKey;
    this.privateKey = privateKey;
  }

  /** room-service: signs and checks. Throws (without the key in the message) if not Ed25519. */
  static fromPrivateKey(base64Der: string): CallTicketService {
    const privateKey = CallTicketService.loadKey(
      () => createPrivateKey({ key: Buffer.from(base64Der, "base64"), format: "der", type: "pkcs8" }),
      "private"
    );
    return new CallTicketService(createPublicKey(privateKey), privateKey);
  }

  /** A media node: checks only. */
  static fromPublicKey(base64Der: string): CallTicketService {
    const publicKey = CallTicketService.loadKey(
      () => createPublicKey({ key: Buffer.from(base64Der, "base64"), format: "der", type: "spki" }),
      "public"
    );
    return new CallTicketService(publicKey, null);
  }

  /** The public key as base64 DER, to give the media nodes. Not a secret. */
  get publicKeyBase64(): string {
    return this.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  }

  sign(claims: CallTicketClaims, nowMs = Date.now()): string {
    if (!this.privateKey) throw new Error("CallTicketService was created from a public key, so it can't sign");
    const payload: CallTicketPayload = {
      ...claims,
      jti: randomUUID(),
      exp: Math.floor(nowMs / 1000) + CallTicketService.TTL_SECONDS,
    };
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = sign(null, Buffer.from(body), this.privateKey).toString("base64url");
    return `${body}.${signature}`;
  }

  /**
   * The payload, if the ticket is genuine, not expired and for `nodeId`.
   * Throws CallTicketError otherwise; its message never contains the ticket.
   */
  verify(ticket: string, nodeId: string, nowMs = Date.now()): CallTicketPayload {
    const parts = ticket.length <= CallTicketService.MAX_LENGTH ? ticket.split(".") : [];
    const [body, signature] = parts;
    if (parts.length !== 2 || !body || !signature) throw new CallTicketError("malformed");

    if (!verify(null, Buffer.from(body), this.publicKey, Buffer.from(signature, "base64url"))) {
      throw new CallTicketError("bad signature");
    }

    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      throw new CallTicketError("malformed payload");
    }
    const payload = CallTicketPayloadSchema.safeParse(json);
    if (!payload.success) throw new CallTicketError("malformed payload");

    if (payload.data.exp * 1000 <= nowMs) throw new CallTicketError("expired");
    if (payload.data.node !== nodeId) throw new CallTicketError("for another node");
    return payload.data;
  }

  private static loadKey(load: () => KeyObject, kind: "private" | "public"): KeyObject {
    let key: KeyObject;
    try {
      key = load();
    } catch {
      throw new Error(`The call ticket ${kind} key is not a valid base64 DER key`);
    }
    if (key.asymmetricKeyType !== "ed25519") {
      throw new Error(`The call ticket ${kind} key must be Ed25519, not ${key.asymmetricKeyType ?? "unknown"}`);
    }
    return key;
  }
}

/** Why a ticket was refused: malformed, bad signature, expired, for another node. */
export class CallTicketError extends Error {
  constructor(reason: string) {
    super(`Call ticket refused: ${reason}`);
    this.name = "CallTicketError";
  }
}
