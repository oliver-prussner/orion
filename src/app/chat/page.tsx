import type { Metadata } from "next";
import { chatModule } from "@/modules/chat";
import { ChatPage } from "@/modules/chat/ui/chat-page";

export const metadata: Metadata = { title: chatModule.label };

export default function Page() {
  return <ChatPage />;
}
