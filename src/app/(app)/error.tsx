"use client";

import { ErrorScreen } from "@/components/error-screen";

/** A page inside the app failed: the menu stays, so people can go on somewhere else. */
export default function AppError(props: { error: unknown; retry: () => void }) {
  return <ErrorScreen {...props} />;
}
