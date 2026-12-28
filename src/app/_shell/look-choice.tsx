"use client";

import { useSyncExternalStore } from "react";
import { LOOK_KEY } from "./look";

const CHOICES = [
  { id: "dark", label: "Always dark" },
  { id: "device", label: "Match my phone" },
] as const;

const listeners = new Set<() => void>();

function choose(id: (typeof CHOICES)[number]["id"]) {
  if (id === "device") document.documentElement.dataset.look = "device";
  else delete document.documentElement.dataset.look;
  try {
    localStorage.setItem(LOOK_KEY, id);
  } catch {
    // Private browsing: the choice lasts until the page closes.
  }
  listeners.forEach((l) => l());
}

/** Dark all the time, or light when the phone is light. */
export function LookChoice() {
  const device = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => document.documentElement.dataset.look === "device",
    () => false,
  );
  return (
    <div role="group" aria-label="Light or dark" className="segments" style={{ "--count": 2, "--at": device ? 1 : 0 } as React.CSSProperties}>
      {CHOICES.map((c) => (
        <button key={c.id} type="button" aria-pressed={(c.id === "device") === device} onClick={() => choose(c.id)}>
          {c.label}
        </button>
      ))}
    </div>
  );
}
