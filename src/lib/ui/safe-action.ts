/** What a form says when its action never came back, so the screen and what was typed stay put. */
export interface ActionResult {
  readonly status: string;
  readonly message: string;
}

/** Whether an error is the phone failing to reach Orion, rather than Orion failing. */
export function isConnectionError(error: unknown): boolean {
  return error instanceof TypeError && /fetch|load failed|network/i.test(error.message);
}

/**
 * Wraps a server action so a lost connection or a fault becomes the form's own
 * message. Left alone, either one replaces the whole screen with the error page.
 * Only when the phone knew it was offline is it certain that nothing was sent.
 */
export function safeAction<S extends ActionResult>(action: (previous: S, form: FormData) => S | Promise<S>): (previous: S, form: FormData) => Promise<S> {
  return async (previous, form) => {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    try {
      return await action(previous, form);
    } catch (error) {
      const digest = error instanceof Error && "digest" in error ? String(error.digest) : "";
      // Redirects and "not found" are thrown by Next.js on purpose.
      if (digest.startsWith("NEXT_")) throw error;
      let message: string;
      if (isConnectionError(error)) {
        message = offline ? "You're offline, so nothing was sent. Press again when you have a connection." : "The connection dropped. Check whether it went through before you press again.";
      } else {
        console.error(error);
        message = `Something went wrong in Orion. Check whether it went through before you press again.${digest ? ` If it keeps happening, tell Claude this code: ${digest}` : ""}`;
      }
      return { ...previous, status: "error", message };
    }
  };
}
