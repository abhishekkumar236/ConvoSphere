import Link from "next/link";
import type { Room } from "./roomsApi";

/** One room in the list; the whole card opens the room. */
export function RoomCard({ room, isHost }: { room: Room; isHost: boolean }) {
  const label = isHost ? "You host this room" : room.access === "invite_only" ? "Invite-only" : "Open to everyone";

  return (
    <Link
      href={`/rooms/${room.id}`}
      className="glass flex h-full flex-col rounded-3xl p-5 transition-colors hover:bg-[var(--glass-hover)] sm:p-6"
    >
      <h2 className="font-display text-lg font-semibold wrap-anywhere">{room.title}</h2>
      <p className="mt-2 line-clamp-3 leading-relaxed text-muted wrap-anywhere">{room.description}</p>
      <p className="mt-auto pt-4 text-sm font-medium text-link">{label}</p>
    </Link>
  );
}
