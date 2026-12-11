import { MicIcon, VideoIcon } from "@/components/icons";

const PEOPLE = [
  { initials: "RK", name: "Ravi", speaking: true },
  { initials: "AS", name: "Asha", speaking: false },
  { initials: "MT", name: "Meera", speaking: false },
  { initials: "JD", name: "Jon", speaking: false },
];

const MESSAGES = [
  { initials: "RK", name: "Ravi", text: "Shall we start the call in five?", mine: false },
  { initials: "AS", name: "You", text: "Yes, joining now.", mine: true },
  { initials: "MT", name: "Meera", text: "Two minutes, grabbing tea.", mine: false },
];

/**
 * A still picture of a room (call + chat), drawn in HTML so it is sharp at any size and
 * follows the theme. Screen readers get the caption instead of the made-up contents.
 */
export function RoomPreview() {
  return (
    <figure className="glass rounded-3xl p-4 sm:p-5">
      <figcaption className="sr-only">
        A room called Weekend plans: four people in a video call, Ravi is speaking, and the room chat beside it.
      </figcaption>
      <div aria-hidden="true">
        <div className="mb-4 flex items-center justify-between">
          <p className="font-display font-semibold">Weekend plans</p>
          <p className="flex items-center gap-2 text-sm text-muted">
            <span className="size-2 rounded-full bg-live" />4 in the call
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1.35fr_1fr]">
          <div>
            <div className="grid grid-cols-2 gap-2">
              {PEOPLE.map((person) => (
                <div
                  key={person.initials}
                  className={`relative grid aspect-[4/3] place-items-center rounded-xl bg-tile font-semibold text-white ${
                    person.speaking ? "shadow-[0_0_0_2px_var(--link),0_0_28px_rgb(var(--glow)/0.7)]" : ""
                  }`}
                >
                  {person.initials}
                  <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/55 px-2 py-0.5 text-xs font-medium">
                    {person.name}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-center gap-2">
              <span className="grid size-10 place-items-center rounded-full border border-line">
                <MicIcon width={18} height={18} />
              </span>
              <span className="grid size-10 place-items-center rounded-full border border-line">
                <VideoIcon width={18} height={18} />
              </span>
            </div>
          </div>

          <ul className="flex flex-col gap-3 text-sm">
            {MESSAGES.map((message) => (
              <li key={message.text} className="flex gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[rgb(var(--glow)/0.2)] text-xs font-semibold">
                  {message.initials}
                </span>
                <div>
                  <p className="font-semibold">{message.name}</p>
                  <p
                    className={
                      message.mine
                        ? "mt-0.5 rounded-lg border border-[rgb(var(--glow)/0.35)] bg-[rgb(var(--glow)/0.18)] px-2.5 py-1.5"
                        : "mt-0.5"
                    }
                  >
                    {message.text}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </figure>
  );
}
