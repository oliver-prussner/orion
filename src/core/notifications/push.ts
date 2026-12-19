import { sendNotification, WebPushError } from "web-push";
import type { AlertRow } from "@/core/db/repositories/automations";
import type { PushSubscriptionRow, PushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { meetsMateriality } from "@/core/finance";

/**
 * Web Push for alerts (C4, issue #96, D-027). The payload holds the alert title
 * and level only; the reason and figures stay in Orion behind sign-in. Pushes
 * are encrypted end to end by the Web Push protocol (the browser vendor's push
 * service cannot read them). Sending never fails a run: errors are counted on
 * the device row and expired devices are removed.
 */

export interface PushMessage {
  title: string;
  body: string;
  /** Page to open when the notification is tapped. */
  url: string;
  /** Notifications with the same tag replace each other. */
  tag: string;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends one push; resolves with the push service's HTTP status. */
export type PushSender = (target: PushTarget, message: PushMessage) => Promise<number>;

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: contact the push services can use. */
  subject: string;
}

/** Reads VAPID settings from the environment; null when push is not set up. */
export function vapidConfigFromEnv(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^(mailto:|https:\/\/)/.test(subject)) throw new Error("VAPID_SUBJECT must start with mailto: or https://");
  return { publicKey, privateKey, subject };
}

export function webPushSender(vapid: VapidConfig): PushSender {
  return async (target, message) => {
    try {
      const result = await sendNotification(target, JSON.stringify(message), {
        vapidDetails: vapid,
        TTL: 24 * 60 * 60,
        urgency: "normal",
      });
      return result.statusCode;
    } catch (error) {
      if (error instanceof WebPushError) return error.statusCode;
      throw error;
    }
  };
}

export function alertMessage(alert: Pick<AlertRow, "title" | "materiality" | "id"> & { level?: AlertRow["level"] }): PushMessage {
  const level =
    alert.level === "act_now" ? "Act now" : alert.materiality === "material" ? "Material alert" : alert.materiality === "notable" ? "Notable alert" : "Orion";
  return { title: alert.title, body: `${level}. Open Orion for why it fired and the figures.`, url: "/automations", tag: `alert-${alert.id}` };
}

export interface PushOutcome {
  sent: number;
  failed: number;
  removed: number;
}

/** Pushes each alert to every device whose level it meets. */
export async function pushAlerts(
  deps: { devices: Pick<PushSubscriptionsRepository, "list" | "recordSuccess" | "recordFailure" | "removeExpired">; send: PushSender },
  alerts: readonly Pick<AlertRow, "id" | "title" | "materiality">[],
): Promise<PushOutcome> {
  const outcome: PushOutcome = { sent: 0, failed: 0, removed: 0 };
  if (alerts.length === 0) return outcome;
  const devices = await deps.devices.list();
  const gone = new Set<string>();
  for (const alert of alerts) {
    for (const device of devices) {
      if (gone.has(device.id) || !meetsMateriality(alert.materiality, device.minMateriality)) continue;
      const status = await sendSafely(deps.send, device, alertMessage(alert));
      if (status >= 200 && status < 300) {
        outcome.sent++;
        await deps.devices.recordSuccess(device.id);
      } else if (status === 404 || status === 410) {
        outcome.removed++;
        gone.add(device.id);
        await deps.devices.removeExpired(device.id);
      } else {
        outcome.failed++;
        await deps.devices.recordFailure(device.id);
      }
    }
  }
  return outcome;
}

async function sendSafely(send: PushSender, device: PushSubscriptionRow, message: PushMessage): Promise<number> {
  try {
    return await send({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, message);
  } catch (error) {
    console.error("Push send failed", error instanceof Error ? error.message : error);
    return 0;
  }
}
