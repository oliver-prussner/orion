"use client";

import { useState, useSyncExternalStore } from "react";
import { deviceName } from "@/lib/ui/device-name";
import { savePushSubscriptionAction, type FormState } from "./actions";

const input = "min-h-11 w-full min-w-0 rounded border border-border px-3";
const label = "flex min-w-0 flex-col gap-1.5 text-sm font-medium";

/** The browser's Push API wants the VAPID public key as bytes. */
function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const subscribeNoop = () => () => {};
function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Turns on alert notifications for this browser or phone (C4, D-027). */
export function EnableNotifications({ publicKey }: { publicKey: string }) {
  const supported = useSyncExternalStore(subscribeNoop, pushSupported, () => false);
  const name = useSyncExternalStore(subscribeNoop, () => deviceName(navigator.userAgent, navigator.maxTouchPoints), () => "This device");
  const [state, setState] = useState<FormState>({ status: "idle", message: "" });
  const [busy, setBusy] = useState(false);

  async function enable(form: FormData) {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState({ status: "error", message: "The browser did not allow notifications. Allow them in the site settings, then try again." });
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const json = subscription.toJSON();
      setState(
        await savePushSubscriptionAction({
          endpoint: json.endpoint,
          keys: json.keys,
          label: form.get("label"),
          minMateriality: form.get("minMateriality"),
        }),
      );
    } catch (error) {
      setState({ status: "error", message: `Could not turn on notifications: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setBusy(false);
    }
  }

  if (!supported) {
    return <p className="text-sm text-muted">This browser cannot receive notifications. On an iPhone, add Orion to the Home Screen first, then open it from there.</p>;
  }
  return (
    <form action={enable} className="flex flex-col items-start gap-3" aria-label="Turn on notifications">
      <button type="submit" disabled={busy} className="btn-primary w-full sm:w-auto">
        {busy ? "Turning on…" : "Turn on alerts on this device"}
      </button>
      <details className="w-full">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">Name and choices</summary>
        <div className="grid grid-cols-1 items-end gap-4 pt-1 sm:grid-cols-2">
          <label className={label}>
            Device name
            <input key={name} name="label" required maxLength={60} defaultValue={name} className={input} />
          </label>
          <label className={label}>
            Notify me about
            <select name="minMateriality" defaultValue="material" className={input}>
              <option value="material">material alerts only</option>
              <option value="notable">notable and material alerts</option>
              <option value="info">every alert</option>
            </select>
          </label>
        </div>
      </details>
      {state.message && (
        <p role="status" className={state.status === "error" ? "text-[0.9375rem] text-negative" : "text-[0.9375rem] font-medium text-positive"}>
          {state.message}
        </p>
      )}
    </form>
  );
}
