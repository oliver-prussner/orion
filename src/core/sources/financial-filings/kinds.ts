import type { AnnouncementKind } from "./types";

/**
 * The provider's 30 filing type codes (GET /filing-types/, read 2026-12-19) with
 * Orion's importance and the signals each can feed (D-041). An unknown code is
 * kept as low importance so a new provider code never drops an announcement.
 */
export const ANNOUNCEMENT_KINDS: readonly AnnouncementKind[] = [
  { code: "ER", category: "results", label: "Results", importance: "high", signals: ["guidance_change", "cash_receipts_accelerating"] },
  { code: "10-K", category: "periodic_report", label: "Annual report", importance: "high", signals: [] },
  { code: "10-K-ESEF", category: "periodic_report", label: "Annual report", importance: "high", signals: [] },
  { code: "IR", category: "periodic_report", label: "Interim or quarterly report", importance: "high", signals: ["cash_receipts_accelerating"] },
  { code: "TAR", category: "takeover", label: "Takeover or merger", importance: "high", signals: [] },
  { code: "CAP", category: "capital", label: "Capital raising or financing", importance: "high", signals: [] },
  { code: "SHA", category: "capital", label: "Share issue or capital change", importance: "medium", signals: [] },
  // No signal by type alone: the same notice covers sales and share grants. The 3Y reader tells them apart (D-058).
  { code: "DIRS", category: "ownership", label: "Director's dealing", importance: "high", signals: [] },
  { code: "MRQ", category: "ownership", label: "Substantial holder change", importance: "medium", signals: ["new_substantial_holder"] },
  { code: "MANG", category: "governance", label: "Board or management change", importance: "medium", signals: [] },
  { code: "LTR", category: "other", label: "Legal proceedings", importance: "high", signals: [] },
  { code: "DLST", category: "other", label: "Delisting", importance: "high", signals: [] },
  { code: "DIV", category: "dividend", label: "Dividend", importance: "medium", signals: [] },
  { code: "POS", category: "capital", label: "Share buy-back", importance: "medium", signals: [] },
  { code: "IP", category: "guidance", label: "Investor presentation", importance: "medium", signals: ["guidance_change"] },
  { code: "CT", category: "results", label: "Call or meeting transcript", importance: "medium", signals: [] },
  { code: "MDA", category: "periodic_report", label: "Management report", importance: "medium", signals: [] },
  { code: "AGM-R", category: "governance", label: "AGM material", importance: "medium", signals: ["guidance_change"] },
  { code: "DVA", category: "governance", label: "Meeting vote results", importance: "low", signals: [] },
  { code: "PSI", category: "governance", label: "Notice of meeting", importance: "low", signals: [] },
  { code: "DEF 14A", category: "governance", label: "Remuneration", importance: "low", signals: [] },
  { code: "AR", category: "periodic_report", label: "Audit report", importance: "medium", signals: [] },
  { code: "CGR", category: "governance", label: "Governance", importance: "low", signals: [] },
  { code: "SR", category: "other", label: "ESG or resource report", importance: "low", signals: [] },
  { code: "XLSX", category: "periodic_report", label: "Financial data supplement", importance: "low", signals: [] },
  { code: "RPA", category: "other", label: "Report or briefing notice", importance: "low", signals: [] },
  { code: "IRAT", category: "capital", label: "Interest rate notice", importance: "low", signals: [] },
  { code: "FS", category: "other", label: "Fund factsheet", importance: "low", signals: [] },
  { code: "NAV", category: "other", label: "Net asset value", importance: "low", signals: [] },
  { code: "RNS", category: "other", label: "Other announcement", importance: "low", signals: [] },
];

const BY_CODE = new Map(ANNOUNCEMENT_KINDS.map((k) => [k.code, k]));

export function announcementKind(code: string, name: string): AnnouncementKind {
  return BY_CODE.get(code) ?? { code, category: "other", label: name, importance: "low", signals: [] };
}
