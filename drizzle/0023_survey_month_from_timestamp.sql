-- Every survey answer now counts for the month of its timestamp (WIB); until now it was the month in
-- the name of its sheet, or the one picked at import. The old month can still be seen in
-- survey_batches.month. Left alone: CSV rows that had no timestamp (they carry the time of the
-- import), and CSV rows whose date is further than a month off (probably read the wrong way round).
UPDATE "survey_responses" r
SET "month" = to_char(r."submitted_at" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')
FROM "survey_batches" b
WHERE b."id" = r."batch_id"
  AND r."month" <> to_char(r."submitted_at" AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')
  AND (
    r."source_key" IS NOT NULL
    OR (
      abs(extract(epoch FROM r."submitted_at" - b."imported_at")) > 600
      AND r."submitted_at" AT TIME ZONE 'Asia/Jakarta' >= to_date(r."month", 'YYYY-MM') - interval '1 month'
      AND r."submitted_at" AT TIME ZONE 'Asia/Jakarta' < to_date(r."month", 'YYYY-MM') + interval '2 months'
    )
  );
