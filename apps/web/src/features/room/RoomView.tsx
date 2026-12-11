"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/buttonClass";
import { FormAlert } from "@/components/ui/FormAlert";
import { CallStage } from "@/features/call/CallStage";
import { useCallSession } from "@/features/call/useCallSession";
import { leaveRoom } from "@/features/rooms/actions";
import { ConfirmAction } from "@/features/rooms/ConfirmAction";
import { CallPanel } from "./CallPanel";
import { ChatPanel } from "./ChatPanel";
import { JoinPrompt } from "./JoinPrompt";
import { PeoplePanel } from "./PeoplePanel";
import { useRoomSession } from "./useRoomSession";

interface RoomViewProps {
  roomId: number;
  access: "open" | "invite_only";
  me: { id: number; username: string };
}

/** A notice in place of the room, with what to do next. */
function RoomNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <section className="glass mt-8 max-w-xl rounded-2xl p-6">
      {children}
      {action && <div className="mt-4">{action}</div>}
    </section>
  );
}

/** The live part of the room page. "Try again" remounts it: a fresh connection and a fresh state. */
export function RoomView(props: RoomViewProps) {
  const [attempt, setAttempt] = useState(0);
  return <LiveRoom key={attempt} {...props} reconnect={() => setAttempt(attempt + 1)} />;
}

/** One screen per RoomStatus (roomReducer.ts). */
function LiveRoom({ roomId, access, me, reconnect }: RoomViewProps & { reconnect: () => void }) {
  const room = useRoomSession(roomId);
  const { state } = room;

  switch (state.status) {
    case "connecting":
      return <output className="mt-8 block text-muted">Connecting to the room…</output>;

    case "not-member":
      return <JoinPrompt roomId={roomId} access={access} onJoined={() => void room.enterAfterJoin()} />;

    case "failed":
      return (
        <div className="mt-8 flex max-w-xl flex-col items-start gap-4">
          <FormAlert tone="error">{state.error}</FormAlert>
          <button type="button" onClick={reconnect} className={buttonClass("secondary")}>
            Try again
          </button>
        </div>
      );

    case "replaced":
      return (
        <RoomNotice
          action={
            <button type="button" onClick={reconnect} className={buttonClass("primary")}>
              Use it here
            </button>
          }
        >
          <p>This room is open in another tab or window.</p>
        </RoomNotice>
      );

    case "gone":
      return (
        <RoomNotice
          action={
            <Link href="/home" className={buttonClass("secondary")}>
              All rooms
            </Link>
          }
        >
          <p>This room was deleted, or you&apos;re no longer a member.</p>
        </RoomNotice>
      );

    case "ready":
    case "reconnecting":
      return <ReadyRoom roomId={roomId} me={me} room={room} />;
  }
}

/**
 * In the room: the call (when on it) above everything, then chat beside the call panel and people.
 * Phones get one column in DOM order: call panel, chat, people. Owns the call, so leaving this
 * screen (room gone, replaced, page closed) also leaves the call.
 */
function ReadyRoom({ roomId, me, room }: { roomId: number; me: RoomViewProps["me"]; room: ReturnType<typeof useRoomSession> }) {
  const { state } = room;
  const call = useCallSession(room.joinCall);

  return (
    <div className="mt-8">
      {state.status === "reconnecting" && (
        <output className="mb-4 block rounded-xl border border-line bg-field px-4 py-3 text-sm">
          Connection lost. Reconnecting…
        </output>
      )}
      {call.state.status === "in-call" && (
        <CallStage state={call.state} onMic={call.setMic} onCamera={call.setCamera} onLeave={call.leave} />
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
        <CallPanel
          call={state.call}
          status={call.state.status}
          notice={call.state.notice}
          onJoin={call.join}
          className="lg:col-start-2 lg:row-start-1"
        />
        <div className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <ChatPanel
            messages={state.messages}
            hasEarlier={state.hasEarlier}
            meId={me.id}
            canSend={state.status === "ready"}
            onSend={room.sendMessage}
            onLoadEarlier={room.loadEarlier}
          />
        </div>
        <aside aria-label="Room details" className="flex flex-col gap-6 lg:col-start-2 lg:row-start-2">
          <PeoplePanel participants={state.participants} meId={me.id} hostId={state.hostId} />
          {state.role === "member" && (
            <ConfirmAction
              label="Leave room"
              question="Leave this room? Its chat and call stop being yours to see."
              confirmLabel="Leave room"
              pendingLabel="Leaving…"
              action={leaveRoom.bind(null, roomId)}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
