import { after } from "next/server";
import { mailCaseMembers } from "@/server/mailer";
import { AUDY_LABEL, handleIntake } from "@/server/intake";
import { logError } from "@/server/log";

/**
 * Ticket intake from Audy AI Medical. Auth: `Authorization: Bearer <AUDY_INTAKE_API_KEY>`,
 * plus `Idempotency-Key`. Details in src/server/intake.ts and the README.
 */
export async function POST(request: Request) {
  try {
    return await handleIntake(request, {
      onCreated: ({ id, notified }) => after(() => mailCaseMembers(id, notified, AUDY_LABEL, "new")),
    });
  } catch (e) {
    logError("intake", e);
    return Response.json({ error: "Gagal membuat tiket, coba lagi" }, { status: 500 });
  }
}
