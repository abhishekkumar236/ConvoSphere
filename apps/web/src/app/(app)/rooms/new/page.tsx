import type { Metadata } from "next";
import Link from "next/link";
import { createRoom } from "@/features/rooms/actions";
import { RoomForm } from "@/features/rooms/RoomForm";
import { inlineLinkClass } from "@/components/ui/inlineLinkClass";

export const metadata: Metadata = { title: "Create a room" };

export default function NewRoomPage() {
  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-14">
      <Link href="/home" className={inlineLinkClass}>
        All rooms
      </Link>
      <h1 className="mt-4 font-display text-4xl font-semibold tracking-tight sm:text-5xl">Create a room</h1>
      <p className="mt-3 text-lg text-muted">You&apos;ll be its host. Anyone can join, chat and start a call.</p>
      <section aria-label="Room details" className="glass mt-8 max-w-2xl rounded-3xl p-6 sm:p-8">
        <RoomForm action={createRoom} submitLabel="Create room" pendingLabel="Creating the room…" />
      </section>
    </main>
  );
}
