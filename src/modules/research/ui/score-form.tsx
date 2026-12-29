"use client";

import { useState } from "react";
import { useKeptForm } from "@/lib/ui/kept-form";
import type { JournalState } from "./journal-actions";
import { scoreOpportunityAction, scoreQualityAction } from "./score-actions";

// No @/core/finance or Zod imports here: client bundle budget (see Valuation notes).
const INITIAL: JournalState = { status: "idle", message: "" };
const input = "rounded border border-border bg-transparent px-2 py-1.5 text-sm";
const LEVELS = ["0", "2.5", "5", "7.5", "10"] as const;
const CATEGORIES = [
  ["2", "Company-reported"],
  ["3", "Company guidance"],
  ["4", "Analyst consensus"],
  ["5", "External research"],
  ["7", "Analytical inference"],
] as const;

export interface ScoreFormField {
  key: string;
  label: string;
  pillar: string;
  kind: "metric" | "rubric";
  unit?: string;
  levels?: readonly string[];
  automatic: string | null;
}

export interface ScoreFormTemplate {
  id: string;
  label: string;
  fields: readonly ScoreFormField[];
}

/** Starting values by form field name (score.x, reason.x, value.x, source.x, category.x). */
export type ScoreFormDefaults = Record<string, Record<string, string>>;

export function QualityScoreForm({
  securityId,
  templates,
  defaults,
  initialTemplate,
  kind = "quality",
  draftId,
}: {
  securityId: string;
  templates: readonly ScoreFormTemplate[];
  defaults: ScoreFormDefaults;
  initialTemplate: string;
  kind?: "quality" | "opportunity";
  /** The connector draft the starting values came from, marked used when the score is saved. */
  draftId?: string;
}) {
  const { state, pending, form } = useKeptForm(kind === "quality" ? scoreQualityAction : scoreOpportunityAction, INITIAL, { clear: false });
  const [templateId, setTemplateId] = useState(initialTemplate);
  // Controlled so a refused score keeps what was typed.
  const [values, setValues] = useState<ScoreFormDefaults>(defaults);
  const template = templates.find((t) => t.id === templateId) ?? templates[0]!;
  const v = (name: string) => values[templateId]?.[name] ?? "";
  const set = (name: string) => (e: { target: { value: string } }) => setValues((all) => ({ ...all, [templateId]: { ...all[templateId], [name]: e.target.value } }));
  const pillars = [...new Set(template.fields.map((f) => f.pillar))];

  return (
    <form {...form} aria-label={kind === "quality" ? "Score quality" : "Score opportunity"} className="flex flex-col gap-3">
      <input type="hidden" name="securityId" value={securityId} />
      {draftId && <input type="hidden" name="draftId" value={draftId} />}
      <label className={templates.length > 1 ? "flex flex-col gap-1 text-sm" : "sr-only"}>
        Template
        <select name="templateId" value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={input}>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted">Leave anything you have not checked blank: it counts as missing (scored 5 with a wide range), which lowers the confidence grade instead of guessing.</p>
      {pillars.map((pillar) => (
        <fieldset key={pillar} className="flex flex-col gap-2 card p-3">
          <legend className="px-1 text-sm font-medium">{pillar}</legend>
          {template.fields
            .filter((f) => f.pillar === pillar)
            .map((f) =>
              f.automatic ? (
                <p key={f.key} className="text-sm text-muted">
                  {f.label}: {f.automatic}
                  {/* A proposed figure for when the stored accounts have none (D-075); they win if they do. */}
                  {v(`value.${f.key}`) !== "" && (
                    <>
                      {`, or ${v(`value.${f.key}`)} if they don't give it (${v(`source.${f.key}`)})`}
                      {["value", "source", "category"].map((part) => (
                        <input key={part} type="hidden" name={`${part}.${f.key}`} value={v(`${part}.${f.key}`)} />
                      ))}
                    </>
                  )}
                </p>
              ) : f.kind === "rubric" ? (
                <div key={f.key} className="flex flex-col gap-1 text-sm">
                  <label className="flex flex-col gap-1">
                    {f.label}
                    <select name={`score.${f.key}`} value={v(`score.${f.key}`)} onChange={set(`score.${f.key}`)} className={input}>
                      <option value="">Not judged</option>
                      {LEVELS.map((l, i) => (
                        <option key={l} value={l}>
                          {l}: {f.levels?.[i]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {v(`score.${f.key}`) !== "" && (
                    <label className="flex flex-col gap-1">
                      <span className="text-muted">Reason</span>
                      <input name={`reason.${f.key}`} maxLength={500} required value={v(`reason.${f.key}`)} onChange={set(`reason.${f.key}`)} className={input} />
                    </label>
                  )}
                </div>
              ) : (
                <div key={f.key} className="flex flex-wrap items-end gap-2 text-sm">
                  <label className="flex flex-col gap-1">
                    {f.label} <span className="text-xs text-muted">{f.unit}</span>
                    <input name={`value.${f.key}`} inputMode="decimal" value={v(`value.${f.key}`)} onChange={set(`value.${f.key}`)} className={`${input} w-28`} />
                  </label>
                  {v(`value.${f.key}`) !== "" && (
                    <>
                      <label className="flex flex-col gap-1">
                        <span className="text-muted">Source</span>
                        <input name={`source.${f.key}`} maxLength={300} required value={v(`source.${f.key}`)} onChange={set(`source.${f.key}`)} className={input} />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-muted">Evidence</span>
                        <select name={`category.${f.key}`} value={v(`category.${f.key}`) || "2"} onChange={set(`category.${f.key}`)} className={input}>
                          {CATEGORIES.map(([c, l]) => (
                            <option key={c} value={c}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                </div>
              ),
            )}
        </fieldset>
      ))}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {kind === "quality" ? "Save quality score" : "Save opportunity score"}
        </button>
        {state.message && (
          <p role="status" className={state.status === "error" ? "text-sm text-negative" : "text-sm"}>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
