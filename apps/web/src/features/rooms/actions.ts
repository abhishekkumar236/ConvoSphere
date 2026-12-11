"use server";

import { redirect } from "next/navigation";
// The subpath, not "types": see docs/web-plan.md ("Importing types in Next").
import { CreateRoomSchema, UpdateRoomSchema } from "types/validators/rooms";
import { redirectIfSessionRefused, requireSession } from "@/features/auth/currentAccount";
import { fieldErrorsFrom, formStateFromApiError, formText, issuesFromZod } from "@/lib/formErrors";
import type { FormState } from "@/lib/formState";
import { ApiError } from "@/lib/ApiClient";
import { ROOM_FIELDS, type RoomField } from "./formState";
import { roomsApi } from "./roomsApi";

// Every action checks the session itself: a Server Action is a public endpoint.
// redirect() stays outside try/catch: it works by throwing.

function roomValues(formData: FormData) {
  return { title: formText(formData, "title").trim(), description: formText(formData, "description").trim() };
}

export async function createRoom(_previous: FormState<RoomField>, formData: FormData): Promise<FormState<RoomField>> {
  const session = await requireSession();
  const values = roomValues(formData);
  const input = CreateRoomSchema.safeParse(values);
  if (!input.success) {
    return { values, fieldErrors: fieldErrorsFrom(issuesFromZod(input.error), ROOM_FIELDS) };
  }

  let roomId: number;
  try {
    roomId = (await roomsApi().create(session.token, input.data)).id;
  } catch (error) {
    return { values, ...formStateFromApiError(redirectIfSessionRefused(error), ROOM_FIELDS, {}) };
  }
  redirect(`/rooms/${roomId}`);
}

/** Bound to the room: updateRoom.bind(null, roomId). */
export async function updateRoom(
  roomId: number,
  _previous: FormState<RoomField>,
  formData: FormData,
): Promise<FormState<RoomField>> {
  const session = await requireSession();
  const values = roomValues(formData);
  const input = UpdateRoomSchema.safeParse(values);
  if (!input.success) {
    return { values, fieldErrors: fieldErrorsFrom(issuesFromZod(input.error), ROOM_FIELDS) };
  }

  try {
    await roomsApi().update(session.token, roomId, input.data);
  } catch (error) {
    return {
      values,
      ...formStateFromApiError(redirectIfSessionRefused(error), ROOM_FIELDS, {
        404: "Only the room's host can edit it.",
      }),
    };
  }
  redirect(`/rooms/${roomId}`);
}

/** The result of a room button (join, leave, delete) that didn't navigate away. */
export interface RoomActionResult {
  error?: string;
}

function messageFor(error: unknown, byStatus: Partial<Record<number, string>>): string {
  const refused = redirectIfSessionRefused(error);
  if (!(refused instanceof ApiError)) throw refused;
  return formStateFromApiError(refused, [], byStatus).message ?? refused.message;
}

/** Host only. Deletes the room for everyone, then goes to the room list. */
export async function deleteRoom(roomId: number): Promise<RoomActionResult> {
  const session = await requireSession();
  try {
    await roomsApi().delete(session.token, roomId);
  } catch (error) {
    return { error: messageFor(error, { 404: "This room is already gone, or you aren't its host." }) };
  }
  redirect("/home");
}

/** Ends the membership (the room stays). Then goes to the room list. */
export async function leaveRoom(roomId: number): Promise<RoomActionResult> {
  const session = await requireSession();
  try {
    await roomsApi().leave(session.token, roomId);
  } catch (error) {
    return { error: messageFor(error, { 404: "You're not a member of this room any more." }) };
  }
  redirect("/home");
}

/** Becomes a member. The room page then enters the room again. */
export async function joinRoom(roomId: number): Promise<RoomActionResult> {
  const session = await requireSession();
  try {
    await roomsApi().join(session.token, roomId);
    return {};
  } catch (error) {
    return {
      error: messageFor(error, {
        403: "This room is invite-only.",
        404: "This room doesn't exist any more.",
      }),
    };
  }
}
