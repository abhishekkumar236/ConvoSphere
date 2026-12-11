import Link from "next/link";
import { useId } from "react";

/** The ConvoSphere mark (a glowing sphere with an orbit) and name; links home. */
export function Logo() {
  // Gradient ids must be unique on the page if the logo appears more than once.
  const id = useId();
  return (
    <Link href="/" className="inline-flex items-center gap-2.5 rounded-lg font-display text-lg font-semibold">
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id={`${id}-sphere`} cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor="#d9ceff" />
            <stop offset="0.55" stopColor="#7c5cff" />
            <stop offset="1" stopColor="#2dd4bf" />
          </radialGradient>
        </defs>
        <circle cx="16" cy="16" r="9" fill={`url(#${id}-sphere)`} />
        <ellipse cx="16" cy="16" rx="14.5" ry="5.5" fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.4" transform="rotate(-20 16 16)" />
      </svg>
      ConvoSphere
    </Link>
  );
}
