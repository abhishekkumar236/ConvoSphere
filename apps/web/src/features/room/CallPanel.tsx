"use client";

import { useEffect, useRef } from "react";
import { VideoIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/buttonClass";
import { FormAlert } from "@/components/ui/FormAlert";
import type { CallStatus } from "@/features/call/callReducer";
import type { CallSummary } from "@/features/realtime/protocol";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

interface CallPanelProps {
  /** The room's call, as room-service reports it (anyone's view). */
  call: CallSummary | null;
  /** This person's part in it. */
  status: CallStatus;
  /** Why their last attempt or call ended. */
  notice: string | null;
  onJoin: () => void;
  className?: string;
}

/** Whether the room's call is on, and the way in. */
export function CallPanel({ call, status, notice, onJoin, className = "" }: CallPanelProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const previous = useRef(status);

  // Back from a call (left, or it ended): focus returns to the way in, not to the top of the page.
  useEffect(() => {
    if (previous.current !== "idle" && status === "idle") buttonRef.current?.focus();
    previous.current = status;
  }, [status]);

  // Phones: one row (what's on, then the button) above the chat. Wide screens: stacked, beside it.
  return (
    <section
      aria-labelledby="call-heading"
      className={`glass flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl p-4 lg:block lg:p-5 ${className}`}
    >
      <div className="min-w-0 flex-1">
        <h2 id="call-heading" className="font-display text-lg font-semibold">
          Call
        </h2>
        {call ? (
          <p className="mt-1 flex items-center gap-2 text-sm lg:mt-2 lg:text-base">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-live" />
            <span>
              {call.participants === 1 ? "1 person" : `${call.participants} people`} on the call since{" "}
              <time dateTime={call.startedAt}>{timeFormat.format(new Date(call.startedAt))}</time>
            </span>
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted lg:mt-2 lg:text-base">No call right now.</p>
        )}
      </div>

      {status === "in-call" ? (
        <p className="text-sm text-muted lg:mt-4">You&apos;re on the call.</p>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={onJoin}
          disabled={status === "joining"}
          className={`${buttonClass("primary")} shrink-0 lg:mt-4 lg:w-full`}
        >
          <VideoIcon />
          {status === "joining" ? "Joining…" : call ? "Join call" : "Start a call"}
        </button>
      )}
      {notice && (
        <div className="w-full lg:mt-4">
          <FormAlert tone="error">{notice}</FormAlert>
        </div>
      )}
    </section>
  );
}
