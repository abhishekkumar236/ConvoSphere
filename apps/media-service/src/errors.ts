import type { SignalingErrorCode } from "types";

/**
 * A refusal the app is told about: { ok: false, error: { code, message } }. The message is for
 * people and never contains tickets or media parameters.
 *   throw new SignalingError("NOT_FOUND", "No such producer");
 */
export class SignalingError extends Error {
  readonly code: SignalingErrorCode;

  constructor(code: SignalingErrorCode, message: string) {
    super(message);
    this.name = "SignalingError";
    this.code = code;
  }
}
