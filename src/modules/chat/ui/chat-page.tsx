import Link from "next/link";
import { chatModule } from "../index";

/**
 * Chat runs in ollie's own Claude chats through the Orion connector (B11,
 * D-031), because an in-app chat would need Claude API spend (D-018).
 */
export function ChatPage() {
  return (
    <section className="page">
      <h1 className="text-[1.6875rem] leading-tight font-bold tracking-tight">{chatModule.label}</h1>
      <p className="mt-2 text-muted">{chatModule.summary}</p>
      <div className="mt-8 card px-4 py-3 text-sm">
        <p>
          Chat with Orion in your own Claude chats: add the Orion connector in Claude, then ask about your portfolio,
          research, valuations, theses and watchlists there. Claude reads Orion&rsquo;s stored data and can save
          research drafts for you to review.
        </p>
        <p className="mt-2 text-muted">
          How to add it: <Link href="/settings#claude-connector" className="underline">Settings, Claude connector</Link>. A
          chat inside Orion itself would need paid Claude API calls, so it is not built (decision D-018).
        </p>
      </div>
    </section>
  );
}
