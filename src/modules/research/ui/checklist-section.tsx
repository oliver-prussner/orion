import { fullDate, savedDay } from "@/lib/ui/dates";
import { companyHref } from "@/lib/company-links";
import Link from "next/link";
import type { Db } from "@/core/db/client";
import { researchChecklistRepository } from "@/core/db/repositories/research-checklist";
import { retrospectivesRepository } from "@/core/db/repositories/retrospectives";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { ChecklistForm } from "./checklist-form";

/** ollie's versioned research checklist, changed from lessons (issue #99). */
export async function ChecklistSection({ db, userId }: { db: Db; userId: string }) {
  const [history, lessons] = await Promise.all([researchChecklistRepository(db, userId).history(), retrospectivesRepository(db, userId).listAll()]);
  const securities = await securityMasterRepository(db).findByIds([...new Set(lessons.map((l) => l.securityId))]);
  const lessonLabel = (id: string) => {
    const l = lessons.find((x) => x.id === id);
    if (!l) return null;
    const first = l.lessons.length > 60 ? `${l.lessons.slice(0, 57)}...` : l.lessons;
    return `${securities.get(l.securityId)?.ticker ?? "?"}, ${fullDate(l.writtenOn)}: ${first}`;
  };
  const current = history[0] ?? null;

  return (
    <div className="flex flex-col gap-3">
      <h2 id="checklist" className="text-lg font-semibold">
        Research checklist
      </h2>
      <p className="text-sm text-muted">Your own points, added to the research instructions after Orion&apos;s template. Change them when a retrospective teaches you something; each change is a new version.</p>
      {current ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="text-xs text-muted">
            Version {current.versionNumber} · {fullDate(savedDay(current.createdAt))}
          </p>
          {current.items.length === 0 ? (
            <p className="text-muted">The checklist is empty.</p>
          ) : (
            <ul aria-label="Current research checklist" className="list-disc pl-5">
              {current.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">No checklist yet.</p>
      )}
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center text-muted">Checklist history ({history.length})</summary>
          <ol aria-label="Checklist versions, newest first" className="mt-2 flex flex-col gap-2">
            {history.map((v) => {
              const lesson = v.retrospectiveId ? lessons.find((l) => l.id === v.retrospectiveId) : null;
              return (
                <li key={v.id}>
                  <span className="text-xs text-muted">
                    Version {v.versionNumber} · {fullDate(savedDay(v.createdAt))} · {v.items.length} item{v.items.length === 1 ? "" : "s"}
                  </span>
                  <p>{v.changeSummary}</p>
                  {lesson && (
                    <p className="text-muted">
                      From the lesson:{" "}
                      <Link href={companyHref(lesson.securityId, "lessons")} className="underline">
                        {lessonLabel(lesson.id)}
                      </Link>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </details>
      )}
      <ChecklistForm items={current?.items ?? []} lessons={lessons.map((l) => ({ id: l.id, label: lessonLabel(l.id)! }))} />
    </div>
  );
}
