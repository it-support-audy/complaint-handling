-- Patrel's Performance now has its own access per card. Every role that could open the menu keeps
-- exactly what it had: all four cards, with Edit where the role had Edit on the menu.
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'perfTeam', CASE WHEN "permissions"->>'perf' LIKE '%E%' THEN 'VE' ELSE 'V' END,
  'perfDaily', CASE WHEN "permissions"->>'perf' LIKE '%E%' THEN 'VE' ELSE 'V' END,
  'perfFrt', 'V',
  'perfTax', CASE WHEN "permissions"->>'perf' LIKE '%E%' THEN 'VE' ELSE 'V' END
)
WHERE "permissions"->>'perf' LIKE '%V%';
