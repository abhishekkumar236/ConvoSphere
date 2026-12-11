import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { redirectIfSessionRefused, requireSession } from "@/features/auth/currentAccount";
import { ApiError } from "@/lib/ApiClient";
import { roomsApi, type Room, type RoomPage } from "./roomsApi";

export const ROOMS_PER_PAGE = 12;

/** "7" → 7; anything that isn't a positive whole number → null. */
export function parsePositiveInt(value: string | string[] | undefined): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return null;
  return Number(value);
}

/** One page of rooms (1-based). */
export async function listRooms(page: number): Promise<RoomPage> {
  const session = await requireSession();
  try {
    return await roomsApi().list(session.token, page, ROOMS_PER_PAGE);
  } catch (error) {
    throw redirectIfSessionRefused(error);
  }
}

/** The room, or the 404 page. Once per render. */
export const getRoom = cache(async (id: number): Promise<Room> => {
  const session = await requireSession();
  try {
    return await roomsApi().get(session.token, id);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw redirectIfSessionRefused(error);
  }
});
