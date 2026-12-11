import type { Participant } from "@/features/realtime/protocol";

interface PeoplePanelProps {
  participants: Participant[];
  meId: number;
  hostId: number | null;
}

/** Who has the room open right now (presence), not every member. */
export function PeoplePanel({ participants, meId, hostId }: PeoplePanelProps) {
  return (
    <section aria-labelledby="people-heading" className="glass rounded-2xl p-5">
      <h2 id="people-heading" className="font-display text-lg font-semibold">
        In the room <span className="font-sans text-base font-normal text-muted">({participants.length})</span>
      </h2>
      <ul className="mt-3 flex flex-col gap-2">
        {participants.map((person) => (
          <li key={person.id} className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-[rgb(var(--glow)/0.2)] text-sm font-semibold uppercase"
            >
              {person.username.slice(0, 1)}
            </span>
            <span className="min-w-0 truncate">
              {person.username}
              {person.id === meId && <span className="text-muted"> (you)</span>}
            </span>
            {person.id === hostId && (
              <span className="ml-auto shrink-0 rounded-full border border-line px-2 py-0.5 text-xs text-muted">Host</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
