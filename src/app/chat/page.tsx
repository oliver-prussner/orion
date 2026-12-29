import type { Metadata } from "next";
import { ChatPage } from "@/modules/chat/ui/chat-page";

export const metadata: Metadata = { title: "Ask Claude" };

export default function Page() {
  return <ChatPage />;
}
