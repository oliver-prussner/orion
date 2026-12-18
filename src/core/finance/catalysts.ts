import { addDays, daysBetween, type PlainDate } from "./dates";

/**
 * Catalyst reminders (roadmap D3, issue #115). Pure date logic: which events
 * fall within the reminder window, and how to say when they are.
 */

export interface DatedEvent {
  readonly id: string;
  readonly eventDate: PlainDate;
}

export class CatalystReminderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalystReminderError";
  }
}

export const MAX_REMINDER_DAYS = 90;

/** Events from `today` up to `daysBefore` days ahead (inclusive), soonest first. */
export function eventsDue<T extends DatedEvent>(events: readonly T[], today: PlainDate, daysBefore: number): T[] {
  if (!Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > MAX_REMINDER_DAYS) {
    throw new CatalystReminderError(`Remind between 0 and ${MAX_REMINDER_DAYS} days before`);
  }
  const last = addDays(today, daysBefore);
  return events.filter((e) => e.eventDate >= today && e.eventDate <= last).sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.id.localeCompare(b.id));
}

/** "today", "tomorrow" or "in 5 days". */
export function whenFrom(today: PlainDate, eventDate: PlainDate): string {
  const days = daysBetween(today, eventDate);
  if (days < 0) throw new CatalystReminderError(`${eventDate} is before ${today}`);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
}
