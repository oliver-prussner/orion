"use client";

import dynamic from "next/dynamic";

/** The forms on Settings, fetched with the part that has them and not ahead of time (see automations/ui/later-forms). */
export const PreferencesForm = dynamic(() => import("./forms").then((m) => m.PreferencesForm));
export const GmailKeyForm = dynamic(() => import("./gmail-key-form").then((m) => m.GmailKeyForm));
