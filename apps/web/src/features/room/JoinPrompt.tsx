"use client";

import { useState, useTransition } from "react";
import { buttonClass } from "@/components/ui/buttonClass";
import { joinRoom } from "@/features/rooms/actions";

interface JoinPromptProps {
  roomId: number;
  access: "open" | "invite_only";
  /** Called once the person is a member: the room is entered again. */
  onJoined: () => void;
}

export function JoinPrompt({ roomId, access, onJoined }: JoinPromptProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (access === "invite_only") {
    return (
      <section className="glass mt-8 max-w-xl rounded-2xl p-6">
        <h2 className="font-display text-xl font-semibold">This room is invite-only</h2>
        <p className="mt-2 text-muted">Only people the host invites can see its chat and call.</p>
      </section>
    );
  }

  const join = () =>
    startTransition(async () => {
      setError(null);
      const result = await joinRoom(roomId);
      if (result.error) setError(result.error);
      else onJoined();
    });

  return (
    <section className="glass mt-8 max-w-xl rounded-2xl p-6">
      <h2 className="font-display text-xl font-semibold">Join to take part</h2>
      <p className="mt-2 text-muted">Members see who&apos;s here, chat and join the call.</p>
      <button type="button" onClick={join} disabled={pending} className={`${buttonClass("primary")} mt-4`}>
        {pending ? "Joining…" : "Join room"}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
