import { gunzipSync } from "node:zlib";
import { revalidatePath } from "next/cache";
import { audit, fail, guarded } from "@/server/guard";
import { actionUser } from "@/server/session";
import { importSurveyCsv } from "@/server/survey-sheet";

export const maxDuration = 120;

/** Of the unpacked file. */
const MAX_BYTES = 30_000_000;

/**
 * Imports a CSV of survey answers, for one month or a whole year. A route and not a server action:
 * a year does not fit in what an action accepts, and is sent packed (gzip) by the page.
 */
export async function POST(request: Request) {
  return Response.json(
    await guarded(async () => {
      const me = await actionUser("surveySheet", "C");
      const form = await request.formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof File)) return fail("survey.errFile");
      let data = Buffer.from(await file.arrayBuffer());
      if (form!.get("packed") === "gzip") {
        try {
          data = gunzipSync(data, { maxOutputLength: MAX_BYTES });
        } catch {
          return fail("survey.errFile");
        }
      }
      if (data.length > MAX_BYTES) return fail("survey.errFile");
      const name = file.name.replace(/[\r\n]/g, " ").slice(0, 200) || "survei.csv";
      const r = await importSurveyCsv(data.toString("utf8"), name, me.id);
      if (!r.ok) return fail(r.error);
      await audit(me, "import", "survey", null, { fileName: name, months: r.months, known: r.known, skipped: r.skipped, noTime: r.noTime });
      revalidatePath("/surveys");
      return r;
    }),
  );
}
