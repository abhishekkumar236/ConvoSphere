"use client";

import { useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { buttonClass } from "@/components/ui/buttonClass";
import { CommandError } from "@/features/realtime/RealtimeClient";
import type { ChatMessage } from "@/features/realtime/protocol";

/** Same limit as room-service's send-message. */
const MAX_MESSAGE_LENGTH = 4000;
/** Closer than this to the bottom counts as "reading the newest messages". */
const NEAR_BOTTOM_PX = 80;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

interface ChatPanelProps {
  messages: ChatMessage[];
  hasEarlier: boolean;
  meId: number;
  /** False while reconnecting: what's typed stays, sending waits. */
  canSend: boolean;
  onSend: (text: string) => Promise<void>;
  onLoadEarlier: () => Promise<void>;
}

function sendErrorText(error: unknown): string {
  if (error instanceof CommandError && error.code === "INVALID_COMMAND") return "This message can't be sent.";
  return "Your message wasn't sent. Check your connection, then try again.";
}

/**
 * Keeps the list where the reader expects it:
 *   earlier messages added on top → the same message stays under the reader's eyes
 *   a new message at the bottom   → follow it, if the reader was at the bottom or sent it
 */
function useChatScroll(messages: ChatMessage[], meId: number) {
  const listRef = useRef<HTMLDivElement>(null);
  const before = useRef({ firstId: "", lastId: "", scrollHeight: 0, scrollTop: 0, nearBottom: true });

  const remember = () => {
    const list = listRef.current;
    if (!list) return;
    before.current = {
      firstId: messages[0]?.id ?? "",
      lastId: messages.at(-1)?.id ?? "",
      scrollHeight: list.scrollHeight,
      scrollTop: list.scrollTop,
      nearBottom: list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_BOTTOM_PX,
    };
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const was = before.current;
    const first = messages[0];
    const last = messages.at(-1);

    if (first && last && first.id !== was.firstId && last.id === was.lastId) {
      list.scrollTop = was.scrollTop + (list.scrollHeight - was.scrollHeight);
    } else if (last && last.id !== was.lastId && (was.nearBottom || last.sender.id === meId)) {
      list.scrollTop = list.scrollHeight;
    }
    remember();
  });

  return { listRef, onScroll: remember };
}

export function ChatPanel({ messages, hasEarlier, meId, canSend, onSend, onLoadEarlier }: ChatPanelProps) {
  const { listRef, onScroll } = useChatScroll(messages, meId);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [loadingEarlier, startLoadingEarlier] = useTransition();

  const send = () => {
    const message = text.trim();
    if (!message || !canSend || sending) return;
    startSending(async () => {
      setSendError(null);
      try {
        await onSend(message);
        setText("");
      } catch (error) {
        setSendError(sendErrorText(error));
      }
    });
  };

  const loadEarlier = () =>
    startLoadingEarlier(async () => {
      setEarlierError(null);
      try {
        await onLoadEarlier();
      } catch {
        setEarlierError("Couldn't load earlier messages. Try again.");
      }
    });

  // Enter sends, Shift+Enter is a new line. Not while an input method is still composing a word.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    // Phones: shorter, so the newest message and the composer fit below the title and the call row.
    <section
      aria-labelledby="chat-heading"
      className="glass flex h-[min(60dvh,42rem)] min-h-96 flex-col rounded-2xl lg:h-[min(70dvh,42rem)]"
    >
      <h2 id="chat-heading" className="border-b border-line px-5 py-3 font-display text-lg font-semibold">
        Chat
      </h2>

      <div
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-label="Chat messages"
        // A scrolling list must be reachable by keyboard to scroll it (axe: scrollable-region-focusable).
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--link)]"
      >
        {hasEarlier && (
          <div className="mb-4 flex flex-col items-center gap-2">
            <button type="button" onClick={loadEarlier} disabled={loadingEarlier} className={buttonClass("ghost")}>
              {loadingEarlier ? "Loading…" : "Load earlier messages"}
            </button>
            {earlierError && (
              <p role="alert" className="text-sm text-danger">
                {earlierError}
              </p>
            )}
          </div>
        )}

        {messages.length === 0 ? (
          <p className="py-10 text-center text-muted">No messages yet. Say hello to the room.</p>
        ) : (
          <ol className="flex flex-col gap-4">
            {messages.map((message) => (
              <li key={message.id}>
                <p className="flex items-baseline gap-2 text-sm">
                  <span className="font-medium wrap-anywhere">
                    {message.sender.id === meId ? "You" : message.sender.username}
                  </span>
                  <time dateTime={message.sentAt} className="shrink-0 text-xs text-muted">
                    {timeFormat.format(new Date(message.sentAt))}
                  </time>
                </p>
                <p className="mt-0.5 leading-relaxed whitespace-pre-wrap wrap-anywhere">{message.text}</p>
              </li>
            ))}
          </ol>
        )}
      </div>

      <form
        className="border-t border-line p-3"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <div className="flex items-end gap-2">
          <textarea
            id="chat-message"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            maxLength={MAX_MESSAGE_LENGTH}
            rows={1}
            placeholder="Write a message"
            aria-describedby={sendError ? "chat-send-error" : undefined}
            className="max-h-40 min-h-11 flex-1 resize-none rounded-xl border border-line bg-field px-4 py-2.5 text-base [field-sizing:content] placeholder:text-muted focus-visible:outline-2 focus-visible:outline-[var(--link)]"
          />
          <button type="submit" disabled={!canSend || sending || !text.trim()} className={buttonClass("primary")}>
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
        {sendError && (
          <p id="chat-send-error" role="alert" className="mt-2 text-sm text-danger">
            {sendError}
          </p>
        )}
      </form>
    </section>
  );
}
