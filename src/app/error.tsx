"use client";

import { ErrorScreen } from "@/components/error-screen";

/** The login page, or the frame around the app pages (menu, signed-in user), failed. */
export default function RootError(props: { error: unknown; retry: () => void }) {
  return (
    <main className="px-4">
      <ErrorScreen {...props} />
    </main>
  );
}
