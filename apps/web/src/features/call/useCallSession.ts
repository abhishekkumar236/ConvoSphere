import { useEffect, useReducer, useRef } from "react";
import type { JoinCallResult } from "@/features/realtime/protocol";
import { callReducer, initialCallState } from "./callReducer";
import { CallSession } from "./CallSession";
import { LocalMedia } from "./LocalMedia";
import { SignalingClient } from "./SignalingClient";

/**
 * The room's call as seen from this page: its state, and join / leave / mic / camera.
 * Each "Join" makes a fresh CallSession; leaving the page (unmount) closes the current one.
 */
export function useCallSession(getTicket: () => Promise<JoinCallResult>) {
  const [state, dispatch] = useReducer(callReducer, initialCallState);
  const sessionRef = useRef<CallSession | null>(null);

  useEffect(() => () => sessionRef.current?.stop(), []);

  // Read the ref only in event handlers, never while rendering.
  const setSending = (kind: "audio" | "video", on: boolean) => {
    sessionRef.current?.setSending(kind, on).catch((error: unknown) => console.error("[call] mic/camera", error));
  };

  return {
    state,
    join: () => {
      sessionRef.current?.stop();
      const session = new CallSession(dispatch, {
        getTicket,
        openMedia: () => new LocalMedia(navigator.mediaDevices).open(),
        connect: (url) => SignalingClient.connect(url),
        createDevice: async () => {
          const { Device } = await import("mediasoup-client");
          return new Device();
        },
      });
      sessionRef.current = session;
      void session.start();
    },
    leave: () => sessionRef.current?.leave(),
    setMic: (on: boolean) => setSending("audio", on),
    setCamera: (on: boolean) => setSending("video", on),
  };
}
