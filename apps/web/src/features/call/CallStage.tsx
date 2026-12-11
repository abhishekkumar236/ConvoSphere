"use client";

import { useEffect, useRef } from "react";
import { LeaveCallIcon, MicIcon, MicOffIcon, VideoIcon, VideoOffIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui/buttonClass";
import type { CallState } from "./callReducer";

interface CallStageProps {
  state: CallState;
  onMic: (on: boolean) => void;
  onCamera: (on: boolean) => void;
  onLeave: () => void;
}

/** Columns for `count` tiles: one fills the stage; two stack on phones; more go 2 / 3 / 4 across. */
function gridClass(count: number): string {
  if (count <= 1) return "mx-auto max-w-3xl grid-cols-1";
  if (count === 2) return "grid-cols-1 sm:grid-cols-2";
  if (count <= 4) return "grid-cols-2";
  if (count <= 9) return "grid-cols-2 md:grid-cols-3";
  return "grid-cols-3 lg:grid-cols-4";
}

/** A live track in a <video>. Always muted: sound plays through RemoteAudio, so hiding a video never silences anyone. */
function TrackVideo({ track, mirrored }: { track: MediaStreamTrack; mirrored: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = new MediaStream([track]);
    return () => {
      video.srcObject = null;
    };
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={`h-full w-full object-cover ${mirrored ? "-scale-x-100" : ""}`}
    />
  );
}

/** Plays someone's mic. Not in the page: an <audio> element made here (Join was a click, so autoplay is allowed). */
function RemoteAudio({ track }: { track: MediaStreamTrack }) {
  useEffect(() => {
    const audio = new Audio();
    audio.srcObject = new MediaStream([track]);
    audio.play().catch((error: unknown) => console.warn("[call] Couldn't play someone's audio", error));
    return () => {
      audio.pause();
      audio.srcObject = null;
    };
  }, [track]);
  return null;
}

interface TileProps {
  name: string;
  video: MediaStreamTrack | null;
  micOff: boolean;
  speaking: boolean;
  mirrored?: boolean;
}

function CallTile({ name, video, micOff, speaking, mirrored = false }: TileProps) {
  return (
    <li
      className={`relative aspect-video overflow-hidden rounded-xl bg-tile text-white transition-shadow duration-200 ${
        speaking ? "shadow-[0_0_0_2px_var(--link),0_0_28px_rgb(var(--glow)/0.7)]" : ""
      }`}
    >
      {video ? (
        <TrackVideo track={video} mirrored={mirrored} />
      ) : (
        <div className="grid h-full place-items-center">
          <span
            aria-hidden="true"
            className="grid size-16 place-items-center rounded-full bg-white/15 font-display text-2xl font-semibold uppercase"
          >
            {name.slice(0, 1)}
          </span>
        </div>
      )}
      <p className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md bg-black/60 px-2 py-0.5 text-sm font-medium">
        {micOff && <MicOffIcon width={16} height={16} className="shrink-0" />}
        <span className="truncate">{name}</span>
        {micOff && <span className="sr-only">, microphone off</span>}
        {speaking && <span className="sr-only">, speaking</span>}
      </p>
    </li>
  );
}

/** The call while on it: everyone's tile (yours first), then mic, camera and leave. */
export function CallStage({ state, onMic, onCamera, onLeave }: CallStageProps) {
  const { local, people, speakerId, me } = state;
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Joining was a click on a button that's gone now: take focus to the call.
  useEffect(() => headingRef.current?.focus(), []);

  const toggle = "h-11 min-w-28 px-4";
  return (
    <section aria-labelledby="call-stage-heading" className="glass mb-6 rounded-2xl p-3 sm:p-4">
      <h2 id="call-stage-heading" ref={headingRef} tabIndex={-1} className="sr-only">
        On the call
      </h2>
      <ul aria-label="People on the call" className={`grid gap-2 sm:gap-3 ${gridClass(people.length + 1)}`}>
        <CallTile
          name={`${me?.username ?? "You"} (you)`}
          video={local.cameraOn ? local.video : null}
          micOff={!local.micOn}
          speaking={me !== null && speakerId === me.userId}
          mirrored
        />
        {people.map((person) => (
          <CallTile
            key={person.userId}
            name={person.username}
            video={person.video && !person.video.paused ? person.video.track : null}
            micOff={!person.audio || person.audio.paused}
            speaking={speakerId === person.userId}
          />
        ))}
      </ul>
      {people.map((person) => person.audio && <RemoteAudio key={person.audio.consumerId} track={person.audio.track} />)}

      <div className="mt-3 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => onMic(!local.micOn)}
          disabled={!local.audio}
          className={`${buttonClass(local.micOn || !local.audio ? "secondary" : "toggled")} ${toggle}`}
        >
          {local.micOn ? <MicIcon /> : <MicOffIcon />}
          {!local.audio ? "No microphone" : local.micOn ? "Mute" : "Unmute"}
        </button>
        <button
          type="button"
          onClick={() => onCamera(!local.cameraOn)}
          disabled={!local.video}
          className={`${buttonClass(local.cameraOn || !local.video ? "secondary" : "toggled")} ${toggle}`}
        >
          {local.cameraOn ? <VideoIcon /> : <VideoOffIcon />}
          {!local.video ? "No camera" : local.cameraOn ? "Stop video" : "Start video"}
        </button>
        <button type="button" onClick={onLeave} className={`${buttonClass("danger")} ${toggle}`}>
          <LeaveCallIcon />
          Leave call
        </button>
      </div>
    </section>
  );
}
