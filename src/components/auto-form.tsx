"use client";

import Form from "next/form";
import type { ReactNode } from "react";

/** A GET form that navigates as soon as one of its selects changes. */
export function AutoForm({ action, className, children }: { action: string; className?: string; children: ReactNode }) {
  return (
    <Form action={action} className={className} onChange={(e) => e.currentTarget.requestSubmit()}>
      {children}
    </Form>
  );
}
