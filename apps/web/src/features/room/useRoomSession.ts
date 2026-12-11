import { useEffect, useReducer, useRef } from "react";
import { getRealtimeLogin } from "@/features/realtime/actions";
import { RealtimeClient } from "@/features/realtime/RealtimeClient";
import { initialRoomState, roomReducer } from "./roomReducer";
import { RoomSession } from "./RoomSession";

/**
 * The live room: its state, plus the actions the page can take. One RoomSession per mount;
 * to start over (after "replaced" or "failed"), remount with a new `key` (RoomView.tsx).
 */
export function useRoomSession(roomId: number) {
  const [state, dispatch] = useReducer(roomReducer, initialRoomState);
  const sessionRef = useRef<RoomSession | null>(null);

  useEffect(() => {
    const session = new RoomSession(roomId, dispatch, { login: getRealtimeLogin, connect: RealtimeClient.connect });
    sessionRef.current = session;
    void session.start();

    // Closing the tab: say goodbye to the room (best effort; unmount does the same).
    const leave = () => session.stop();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      session.stop();
    };
  }, [roomId]);

  // Read the ref only when called (in event handlers), never while rendering.
  const session = () => {
    if (!sessionRef.current) throw new Error("The room isn't connected yet");
    return sessionRef.current;
  };

  return {
    state,
    sendMessage: (text: string) => session().sendMessage(text),
    loadEarlier: () => session().loadEarlier(),
    enterAfterJoin: () => session().enterAfterJoin(),
    joinCall: () => session().joinCall(),
  };
}
