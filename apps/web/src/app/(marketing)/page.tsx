import Link from "next/link";
import { Aurora } from "@/components/Aurora";
import { ChatIcon, RoomsIcon, VideoIcon } from "@/components/icons";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { buttonClass } from "@/components/ui/buttonClass";
import { RoomPreview } from "./_components/RoomPreview";

const FEATURES = [
  {
    Icon: RoomsIcon,
    title: "Rooms",
    text: "Make a room for any group and let people join. A host can hand the room to someone else before leaving.",
  },
  {
    Icon: ChatIcon,
    title: "Live chat",
    text: "Messages reach everyone in the room the moment they're sent, and stay for 48 hours.",
  },
  {
    Icon: VideoIcon,
    title: "Video calls",
    text: "Start a call from any room. The person speaking is highlighted, and you choose whose video is large.",
  },
];

export default function LandingPage() {
  return (
    <>
      <Aurora />
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Logo />
        <nav aria-label="Account" className="flex items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <Link href="/login" className={buttonClass("ghost")}>
            Log in
          </Link>
          <Link href="/signup" className={`${buttonClass("primary")} max-sm:hidden`}>
            Sign up
          </Link>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <section className="grid items-center gap-12 py-12 lg:grid-cols-[1fr_1.05fr] lg:py-20">
          <div>
            <h1 className="max-w-[14ch] font-display text-[2.75rem] leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
              Every room, a little world of its own.
            </h1>
            <p className="mt-5 max-w-[46ch] text-lg leading-relaxed text-muted">
              Open a room, chat with everyone in it, and start a video call when you&apos;d rather talk.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/signup" className={buttonClass("primary", "lg")}>
                Create your account
              </Link>
              <Link href="/login" className={buttonClass("secondary", "lg")}>
                Log in
              </Link>
            </div>
          </div>
          <RoomPreview />
        </section>

        <section aria-labelledby="features-heading" className="glass grid rounded-3xl md:grid-cols-3">
          <h2 id="features-heading" className="sr-only">
            What you can do in ConvoSphere
          </h2>
          {FEATURES.map(({ Icon, title, text }) => (
            <div key={title} className="border-line p-6 not-last:border-b sm:p-8 md:not-last:border-r md:not-last:border-b-0">
              <Icon className="text-link" width={24} height={24} />
              <h3 className="mt-4 font-display text-lg font-semibold">{title}</h3>
              <p className="mt-2 leading-relaxed text-muted">{text}</p>
            </div>
          ))}
        </section>
      </main>
    </>
  );
}
