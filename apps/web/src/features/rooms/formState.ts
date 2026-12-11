// Shared by the Server Actions and the client form, so nothing server-only here.

export const ROOM_FIELDS = ["title", "description"] as const;
export type RoomField = (typeof ROOM_FIELDS)[number];

/** Longest values the api accepts (CreateRoomSchema), shown as maxLength on the inputs. */
export const ROOM_LIMITS = { title: 255, description: 2000 } as const;
