import Link from "next/link";
import { buttonClass } from "@/components/ui/buttonClass";

export default function RoomNotFound() {
  return (
    <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 lg:py-16">
      <section className="glass max-w-xl rounded-3xl p-6 sm:p-8">
        <h1 className="font-display text-2xl font-semibold">This room doesn&apos;t exist</h1>
        <p className="mt-2 leading-relaxed text-muted">It may have been deleted by its host.</p>
        <Link href="/home" className={`${buttonClass("primary")} mt-6`}>
          See all rooms
        </Link>
      </section>
    </main>
  );
}
