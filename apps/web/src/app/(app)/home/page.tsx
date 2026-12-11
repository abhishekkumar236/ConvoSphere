import type { Metadata } from "next";
import Link from "next/link";
import { RoomsIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/buttonClass";
import { getCurrentAccount } from "@/features/auth/currentAccount";
import { Pagination } from "@/features/rooms/Pagination";
import { listRooms, parsePositiveInt } from "@/features/rooms/queries";
import { RoomCard } from "@/features/rooms/RoomCard";

export const metadata: Metadata = { title: "Rooms" };

export default async function HomePage({ searchParams }: PageProps<"/home">) {
  const page = parsePositiveInt((await searchParams).page) ?? 1;
  const [account, rooms] = await Promise.all([getCurrentAccount(), listRooms(page)]);

  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-14">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Rooms</h1>
          {/* wrap-anywhere: a long email has no spaces to break at, and would push the page sideways on phones. */}
          <p className="mt-3 text-lg text-muted wrap-anywhere">Signed in as {account.email}</p>
        </div>
        <Link href="/rooms/new" className={buttonClass("primary")}>
          Create room
        </Link>
      </div>

      {rooms.items.length === 0 ? (
        <section className="glass mt-10 max-w-2xl rounded-3xl p-6 sm:p-8">
          <RoomsIcon className="text-link" width={24} height={24} />
          <h2 className="mt-4 font-display text-xl font-semibold">No rooms yet</h2>
          <p className="mt-2 leading-relaxed text-muted">
            Create the first one: you&apos;ll be its host, and anyone can join to chat and start a call.
          </p>
        </section>
      ) : (
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rooms.items.map((room) => (
            <li key={room.id}>
              <RoomCard room={room} isHost={room.host_id === account.id} />
            </li>
          ))}
        </ul>
      )}

      <Pagination basePath="/home" page={rooms.meta.page} totalPages={rooms.meta.totalPages} />
    </main>
  );
}
