import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";

// Every signed-in page (library and chats) shares this layout, so the sidebar
// stays on screen while you navigate. /login is outside the (app) group.
export const instant = false;

export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh">
          <div className="hidden w-72 bg-side lg:block" />
          <div className="flex-1" />
        </div>
      }
    >
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
