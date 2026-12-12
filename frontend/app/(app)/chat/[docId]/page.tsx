import ChatView from "./chat-view";

// Browser-only page (auth token in localStorage): opt out of Next's
// instant-navigation validation, same as the library page.
export const instant = false;

export default function ChatPage() {
  return <ChatView />;
}
