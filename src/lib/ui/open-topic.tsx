"use client";

import { useEffect } from "react";

/** Unfolds whatever hides the part an address such as #track-record names, then goes to it. */
export function openTopic() {
  const target = document.getElementById(location.hash.slice(1));
  if (!target) return;
  for (let fold = target.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
  target.scrollIntoView();
}

/** For a screen of `Topics` that other screens link into. */
export function OpenTopic() {
  useEffect(() => {
    if (location.hash) openTopic();
    addEventListener("hashchange", openTopic);
    return () => removeEventListener("hashchange", openTopic);
  }, []);
  return null;
}
