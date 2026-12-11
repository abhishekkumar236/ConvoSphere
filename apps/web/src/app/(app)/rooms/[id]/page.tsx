import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonClass } from "@/components/ui/buttonClass";
import { inlineLinkClass } from "@/components/ui/inlineLinkClass";
import { getCurrentAccount } from "@/features/auth/currentAccount";
import { RoomView } from "@/features/room/RoomView";
import { deleteRoom } from "@/features/rooms/actions";
import { ConfirmAction } from "@/features/rooms/ConfirmAction";
import { getRoom, parsePositiveInt } from "@/features/rooms/queries";

export async function generateMetadata({ params }: PageProps<"/rooms/[id]">): Promise<Metadata> {
  const roomId = parsePositiveInt((await params).id);
  return { title: roomId ? (await getRoom(roomId)).title : "Room" };
}

export default async function RoomPage({ params }: PageProps<"/rooms/[id]">) {
  const roomId = parsePositiveInt((await params).id);
  if (!roomId) notFound();
  const [account, room] = await Promise.all([getCurrentAccount(), getRoom(roomId)]);
  const isHost = room.host_id === account.id;

  return (
    <main className="mx-auto max-w-6xl px-5 pt-4 pb-10 sm:px-8">
      <Link href="/home" className={inlineLinkClass}>
        All rooms
      </Link>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">{room.title}</h1>
          <p className="mt-2 max-w-[70ch] leading-relaxed text-muted wrap-anywhere">{room.description}</p>
        </div>
        {isHost && (
          <div className="flex flex-wrap items-start gap-2">
            <Link href={`/rooms/${room.id}/edit`} className={buttonClass("ghost")}>
              Edit
            </Link>
            <ConfirmAction
              label="Delete room"
              question="Delete this room for everyone? Its chat goes with it. This can't be undone."
              confirmLabel="Delete for everyone"
              pendingLabel="Deleting…"
              action={deleteRoom.bind(null, room.id)}
            />
          </div>
        )}
      </div>

      <RoomView roomId={room.id} access={room.access} me={{ id: account.id, username: account.username }} />
    </main>
  );
}
