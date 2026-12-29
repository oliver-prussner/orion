"use client";

import dynamic from "next/dynamic";

/**
 * The folded forms on Alerts, each in its own file of code. Next.js fetches the
 * code of linked screens ahead of a tap; this keeps the forms out of that until
 * the part of Alerts that has them is opened.
 */
export const NewAutomationForm = dynamic(() => import("./forms").then((m) => m.NewAutomationForm));
export const NewEventForm = dynamic(() => import("./event-form").then((m) => m.NewEventForm));
export const NewCatalystForm = dynamic(() => import("./catalyst-form").then((m) => m.NewCatalystForm));
