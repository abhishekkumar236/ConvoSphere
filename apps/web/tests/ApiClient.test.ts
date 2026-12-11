import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { API_UNREACHABLE, ApiClient, ApiError } from "@/lib/ApiClient";

const schema = z.object({ id: z.number() });
const client = new ApiClient("http://api.test/api/v1", 50);

function answer(status: number, body: unknown) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

afterEach(() => vi.unstubAllGlobals());

describe("ApiClient", () => {
  it("returns `data` from a success answer and sends the body and token", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => answer(200, { success: true, data: { id: 7 } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(client.request("/things", { method: "POST", body: { a: 1 }, token: "t0k", schema })).resolves.toEqual({ id: 7 });

    const [url, init = {}] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("http://api.test/api/v1/things");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toMatchObject({ Authorization: "Bearer t0k", "Content-Type": "application/json" });
  });

  it("sends no Authorization or Content-Type header when there is no token or body", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => answer(200, { success: true, data: { id: 1 } }));
    vi.stubGlobal("fetch", fetchMock);

    await client.request("/things/1", { schema });

    const [, init = {}] = fetchMock.mock.calls[0] ?? [];
    expect(init.headers).toEqual({ Accept: "application/json" });
    expect(init.body).toBeUndefined();
  });

  it("turns an error answer into ApiError with its status, message and field details", async () => {
    const details = [{ path: "email", message: "Invalid email address" }];
    vi.stubGlobal("fetch", async () => answer(400, { success: false, message: "Validation failed", status: 400, details }));

    const error = await caught(client.request("/auth/signup", { method: "POST", body: {}, schema }));
    expect(error.status).toBe(400);
    expect(error.message).toBe("Validation failed");
    expect(error.details).toEqual(details);
  });

  it("keeps the status when an error answer isn't the api's JSON (e.g. a proxy's HTML page)", async () => {
    vi.stubGlobal("fetch", async () => answer(502, "<html>Bad gateway</html>"));

    const error = await caught(client.request("/x", { schema }));
    expect(error.status).toBe(502);
    expect(error.details).toEqual([]);
  });

  it("refuses a success answer whose data doesn't match the schema (502)", async () => {
    vi.stubGlobal("fetch", async () => answer(200, { success: true, data: { id: "7" } }));

    expect((await caught(client.request("/x", { schema }))).status).toBe(502);
  });

  it("reports a network failure as unreachable (503)", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });

    expect((await caught(client.request("/x", { schema }))).status).toBe(API_UNREACHABLE);
  });

  it("gives up after the timeout and reports unreachable (503)", async () => {
    // A fetch that never answers, and stops only when its signal aborts.
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    );

    const started = Date.now();
    expect((await caught(client.request("/slow", { schema }))).status).toBe(API_UNREACHABLE);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
