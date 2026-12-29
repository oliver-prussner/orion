import type { Metadata } from "next";
import { LookChoice } from "@/app/_shell/look-choice";
import { MORE } from "@/app/_shell/navigation";
import { LinkRow, List, PageTitle, Section } from "@/lib/ui/kit";

export const metadata: Metadata = { title: "More" };

export default function Page() {
  return (
    <div className="page">
      <PageTitle title="More" />
      <div className="mt-6 flex flex-col gap-7">
        {MORE.map((g) => (
          <Section key={g.title} title={g.title}>
            <List label={g.title}>
              {g.links.map((l) => (
                <LinkRow opens key={l.href} href={l.href} title={l.label} detail={l.hint} />
              ))}
            </List>
          </Section>
        ))}
        <Section title="Light or dark">
          <LookChoice />
        </Section>
      </div>
    </div>
  );
}
