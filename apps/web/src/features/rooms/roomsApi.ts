import "server-only";
import { z } from "zod";
import type { CreateRoom, UpdateRoom } from "types";
import { apiClient, type ApiClient } from "@/lib/ApiClient";

export const RoomSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  description: z.string(),
  image: z.string().nullable(),
  host_id: z.number().int().positive(),
  access: z.enum(["open", "invite_only"]),
  created_at: z.string(),
});

const RoomPageSchema = z.object({
  items: z.array(RoomSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    totalItems: z.number().int(),
    totalPages: z.number().int(),
  }),
});

// POST /rooms/:id/leave: { outcome: "left" | "host_transferred" | "room_deleted", ... }
const LeaveResultSchema = z.object({ outcome: z.enum(["left", "host_transferred", "room_deleted"]) });

export type Room = z.infer<typeof RoomSchema>;
export type RoomPage = z.infer<typeof RoomPageSchema>;
export type LeaveOutcome = z.infer<typeof LeaveResultSchema>["outcome"];

/** The api's room endpoints, all as the logged-in person (token). Errors arrive as ApiError. */
export class RoomsApi {
  constructor(private readonly api: ApiClient) {}

  list(token: string, page: number, pageSize: number): Promise<RoomPage> {
    return this.api.request(`/rooms?page=${page}&pageSize=${pageSize}`, { token, schema: RoomPageSchema });
  }

  get(token: string, id: number): Promise<Room> {
    return this.api.request(`/rooms/${id}`, { token, schema: RoomSchema });
  }

  create(token: string, data: CreateRoom): Promise<Room> {
    return this.api.request("/rooms", { method: "POST", token, body: data, schema: RoomSchema });
  }

  /** Host only; anyone else gets 404. */
  update(token: string, id: number, data: UpdateRoom): Promise<Room> {
    return this.api.request(`/rooms/${id}`, { method: "PATCH", token, body: data, schema: RoomSchema });
  }

  /** Host only; anyone else gets 404. */
  async delete(token: string, id: number): Promise<void> {
    await this.api.request(`/rooms/${id}`, { method: "DELETE", token, schema: z.unknown() });
  }

  /** Safe to repeat: already a member → 200 again. Invite-only → 403. */
  async join(token: string, id: number): Promise<void> {
    await this.api.request(`/rooms/${id}/join`, { method: "POST", token, body: {}, schema: z.unknown() });
  }

  async leave(token: string, id: number): Promise<LeaveOutcome> {
    const result = await this.api.request(`/rooms/${id}/leave`, { method: "POST", token, body: {}, schema: LeaveResultSchema });
    return result.outcome;
  }
}

export function roomsApi(): RoomsApi {
  return new RoomsApi(apiClient());
}
