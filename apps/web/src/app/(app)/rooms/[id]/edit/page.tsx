import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { inlineLinkClass } from "@/components/ui/inlineLinkClass";
import { getCurrentAccount } from "@/features/auth/currentAccount";
import { updateRoom } from "@/features/rooms/actions";
import { getRoom, parsePositiveInt } from "@/features/rooms/queries";
import { RoomForm } from "@/features/rooms/RoomForm";

export const metadata: Metadata = { title: "Edit room" };

export default async function EditRoomPage({ params }: PageProps<"/rooms/[id]/edit">) {
  const roomId = parsePositiveInt((await params).id);
  if (!roomId) notFound();
  const [account, room] = await Promise.all([getCurrentAccount(), getRoom(roomId)]);
  // Only the host edits (the api refuses anyone else with 404 too).
  if (room.host_id !== account.id) notFound();

  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-14">
      <Link href={`/rooms/${room.id}`} className={inlineLinkClass}>
        Back to the room
      </Link>
      <h1 className="mt-4 font-display text-4xl font-semibold tracking-tight wrap-anywhere sm:text-5xl">Edit room</h1>
      <section aria-label="Room details" className="glass mt-8 max-w-2xl rounded-3xl p-6 sm:p-8">
        <RoomForm
          action={updateRoom.bind(null, room.id)}
          initial={{ title: room.title, description: room.description }}
          submitLabel="Save changes"
          pendingLabel="Saving…"
        />
      </section>
    </main>
  );
}
