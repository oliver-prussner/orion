import Link from "next/link";
import { List, PageTitle, Row, Section } from "@/lib/ui/kit";

const ASK = [
  { title: "What needs me this week?", detail: "Reads your weekly briefing" },
  { title: "Has anything changed my reasons for owning a company?", detail: "Checks the news against what you wrote down" },
  { title: "Research a company for me", detail: "Saves a draft in Orion for you to check" },
] as const;

/**
 * Chat runs in ollie's own Claude chats through the Orion connector (B11,
 * D-031), because an in-app chat would need Claude API spend (D-018).
 */
export function ChatPage() {
  return (
    <section className="page">
      <PageTitle title="Ask Claude" back={{ href: "/more", label: "More" }}>
        Ask about your portfolio and research in your own Claude chats. Claude reads what Orion has stored and can save drafts for you to check.
      </PageTitle>
      <div className="mt-6 flex max-w-2xl flex-col gap-7">
        <div className="flex flex-wrap items-center gap-3">
          <a href="https://claude.ai/new" target="_blank" rel="noreferrer" className="btn-primary">
            Open Claude
          </a>
          <Link href="/settings?show=connections#claude-connector" className="inline-flex min-h-11 items-center px-2 font-semibold text-accent">
            How to connect it
          </Link>
        </div>
        <Section title="Things to ask">
          <List label="Things to ask">
            {ASK.map((a) => (
              <Row key={a.title} title={a.title} detail={a.detail} />
            ))}
          </List>
        </Section>
        <p className="text-sm text-muted">A chat inside Orion itself would cost money for each answer, so Orion uses your own Claude instead.</p>
      </div>
    </section>
  );
}
