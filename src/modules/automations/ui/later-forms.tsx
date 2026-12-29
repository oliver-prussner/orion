"use client";

import dynamic from "next/dynamic";

/**
 * The form for a new rule, in its own file of code. Next.js fetches the code of
 * linked screens ahead of a tap; this keeps the form out of that until the
 * Watching part of Alerts is opened.
 */
export const NewAutomationForm = dynamic(() => import("./forms").then((m) => m.NewAutomationForm));
