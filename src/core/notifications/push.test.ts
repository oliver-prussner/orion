import { describe, expect, it } from "vitest";
import type { PushSubscriptionRow } from "@/core/db/repositories/push-subscriptions";
import { alertMessage, pushAlerts, vapidConfigFromEnv, type PushSender } from "./push";

const device = (id: string, minMateriality: PushSubscriptionRow["minMateriality"]): PushSubscriptionRow => ({
  id,
  userId: "u",
  endpoint: `https://push.example.com/${id}`,
  p256dh: "k",
  auth: "a",
  label: id,
  minMateriality,
  lastSuccessAt: null,
  failureCount: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
});

function fakeDevices(rows: PushSubscriptionRow[]) {
  const log: string[] = [];
  return {
    log,
    devices: {
      list: async () => rows,
      recordSuccess: async (id: string) => void log.push(`ok:${id}`),
      recordFailure: async (id: string) => void log.push(`fail:${id}`),
      removeExpired: async (id: string) => void log.push(`gone:${id}`),
    },
  };
}

describe("pushAlerts", () => {
  it("sends each alert only to devices whose level it meets, and handles expired and failing devices", async () => {
    const { devices, log } = fakeDevices([device("phone", "material"), device("laptop", "info"), device("old", "info"), device("flaky", "notable")]);
    const sent: string[] = [];
    const send: PushSender = async (target, message) => {
      sent.push(`${target.endpoint.split("/").pop()}:${message.title}`);
      if (target.endpoint.endsWith("old")) return 410;
      if (target.endpoint.endsWith("flaky")) throw new Error("network");
      return 201;
    };
    const outcome = await pushAlerts({ devices, send }, [
      { id: "1", title: "XYZ moved down more than 5%", materiality: "material" },
      { id: "2", title: "ABC closed above AUD 10", materiality: "notable" },
    ]);
    expect(sent).toEqual([
      "phone:XYZ moved down more than 5%",
      "laptop:XYZ moved down more than 5%",
      "old:XYZ moved down more than 5%",
      "flaky:XYZ moved down more than 5%",
      "laptop:ABC closed above AUD 10",
      "flaky:ABC closed above AUD 10",
    ]);
    expect(outcome).toEqual({ sent: 3, failed: 2, removed: 1 });
    expect(log).toEqual(["ok:phone", "ok:laptop", "gone:old", "fail:flaky", "ok:laptop", "fail:flaky"]);
  });

  it("does nothing without alerts", async () => {
    const { devices } = fakeDevices([device("phone", "info")]);
    expect(await pushAlerts({ devices, send: async () => 201 }, [])).toEqual({ sent: 0, failed: 0, removed: 0 });
  });

  it("keeps the reason and figures out of the push payload", () => {
    expect(alertMessage({ id: "9", title: "T", materiality: "material" })).toEqual({
      title: "T",
      body: "Material alert. Open Orion for why it fired and the figures.",
      url: "/automations",
      tag: "alert-9",
    });
  });
});

describe("vapidConfigFromEnv", () => {
  it("is null until all three settings exist, and checks the contact", () => {
    expect(vapidConfigFromEnv({})).toBeNull();
    expect(vapidConfigFromEnv({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "s" })).toBeNull();
    expect(vapidConfigFromEnv({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "s", VAPID_SUBJECT: "mailto:me@example.com" })).toEqual({
      publicKey: "p",
      privateKey: "s",
      subject: "mailto:me@example.com",
    });
    expect(() => vapidConfigFromEnv({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "s", VAPID_SUBJECT: "me" })).toThrow(/mailto/);
  });
});
