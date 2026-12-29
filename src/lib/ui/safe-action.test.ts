import { afterEach, describe, expect, it, vi } from "vitest";
import { safeAction } from "./safe-action";

const START = { status: "idle", message: "", values: { code: "CMM" } };
const failing = (error: unknown) => safeAction<typeof START>(() => Promise.reject(error));

afterEach(() => vi.unstubAllGlobals());

describe("safeAction", () => {
  it("passes a normal answer through", async () => {
    expect(await safeAction<typeof START>((s) => ({ ...s, message: "Saved." }))(START, new FormData())).toEqual({ ...START, message: "Saved." });
  });

  it("says nothing was sent only when the phone was offline", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(await failing(new TypeError("Failed to fetch"))(START, new FormData())).toMatchObject({ status: "error", message: expect.stringContaining("nothing was sent"), values: START.values });
    vi.stubGlobal("navigator", { onLine: true });
    expect((await failing(new TypeError("Load failed"))(START, new FormData())).message).toMatch(/connection dropped. Check whether it went through/);
  });

  it("gives the code of a fault on the server", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await failing(Object.assign(new Error("hidden"), { digest: "123" }))(START, new FormData())).message).toMatch(/went wrong in Orion.*code: 123$/);
  });

  it("lets a redirect through", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/valuation;303;" });
    await expect(failing(redirect)(START, new FormData())).rejects.toBe(redirect);
  });
});
