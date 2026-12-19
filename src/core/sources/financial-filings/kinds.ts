import type { AnnouncementKind } from "./types";

/**
 * The provider's 30 filing type codes (GET /filing-types/, read 2026-12-19) with
 * Orion's importance and the signals each can feed (D-041). An unknown code is
 * kept as low importance so a new provider code never drops an announcement.
 */
export const ANNOUNCEMENT_KINDS: readonly AnnouncementKind[] = [
  { code: "ER", label: "Results", importance: "high", signals: ["guidance_change", "cash_receipts_accelerating"] },
  { code: "10-K", label: "Annual report", importance: "high", signals: [] },
  { code: "10-K-ESEF", label: "Annual report", importance: "high", signals: [] },
  { code: "IR", label: "Interim or quarterly report", importance: "high", signals: ["cash_receipts_accelerating"] },
  { code: "TAR", label: "Takeover or merger", importance: "high", signals: [] },
  { code: "CAP", label: "Capital raising or financing", importance: "high", signals: [] },
  { code: "SHA", label: "Share issue or capital change", importance: "medium", signals: [] },
  { code: "DIRS", label: "Director's dealing", importance: "high", signals: ["director_buying_cluster"] },
  { code: "MRQ", label: "Substantial holder change", importance: "medium", signals: ["new_substantial_holder"] },
  { code: "MANG", label: "Board or management change", importance: "medium", signals: [] },
  { code: "LTR", label: "Legal proceedings", importance: "high", signals: [] },
  { code: "DLST", label: "Delisting", importance: "high", signals: [] },
  { code: "DIV", label: "Dividend", importance: "medium", signals: [] },
  { code: "POS", label: "Share buy-back", importance: "medium", signals: [] },
  { code: "IP", label: "Investor presentation", importance: "medium", signals: ["guidance_change"] },
  { code: "CT", label: "Call or meeting transcript", importance: "medium", signals: [] },
  { code: "MDA", label: "Management report", importance: "medium", signals: [] },
  { code: "AGM-R", label: "AGM material", importance: "medium", signals: ["guidance_change"] },
  { code: "DVA", label: "Meeting vote results", importance: "low", signals: [] },
  { code: "PSI", label: "Notice of meeting", importance: "low", signals: [] },
  { code: "DEF 14A", label: "Remuneration", importance: "low", signals: [] },
  { code: "AR", label: "Audit report", importance: "medium", signals: [] },
  { code: "CGR", label: "Governance", importance: "low", signals: [] },
  { code: "SR", label: "ESG or resource report", importance: "low", signals: [] },
  { code: "XLSX", label: "Financial data supplement", importance: "low", signals: [] },
  { code: "RPA", label: "Report or briefing notice", importance: "low", signals: [] },
  { code: "IRAT", label: "Interest rate notice", importance: "low", signals: [] },
  { code: "FS", label: "Fund factsheet", importance: "low", signals: [] },
  { code: "NAV", label: "Net asset value", importance: "low", signals: [] },
  { code: "RNS", label: "Other announcement", importance: "low", signals: [] },
];

const BY_CODE = new Map(ANNOUNCEMENT_KINDS.map((k) => [k.code, k]));

export function announcementKind(code: string, name: string): AnnouncementKind {
  return BY_CODE.get(code) ?? { code, label: name, importance: "low", signals: [] };
}
