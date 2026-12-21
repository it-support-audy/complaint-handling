-- Every menu now has its own access per card. Each role keeps what it had: all cards of the menus it
-- could open, with the create / edit / delete / export rights those menus had. Patrel's Performance
-- was done in 0011. Rights that moved to a card stay on the menu entry, where they are ignored.
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'dashKpi', 'V',
  'dashStuck', 'V',
  'dashSource', 'V',
  'dashDue', 'V'
)
WHERE "permissions"->>'dash' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'mineKpi', 'V',
  'mineNeeds', 'V',
  'mineInbox', 'V',
  'mineTeam', 'V',
  'mineFrt', 'V'
)
WHERE "permissions"->>'mine' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'caseMembers', 'V' || CASE WHEN "permissions"->>'case' LIKE '%E%' THEN 'E' ELSE '' END,
  'caseChrono', 'V',
  'caseThread', 'V' || CASE WHEN "permissions"->>'case' LIKE '%E%' THEN 'E' ELSE '' END,
  'caseAi', 'V',
  'caseSla', 'V',
  'caseScore', 'V',
  'caseComp', 'V' || CASE WHEN "permissions"->>'case' LIKE '%E%' THEN 'E' ELSE '' END
)
WHERE "permissions"->>'case' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'surveyKpi', 'V',
  'surveySheet', 'V' || CASE WHEN "permissions"->>'survey' LIKE '%C%' THEN 'C' ELSE '' END || CASE WHEN "permissions"->>'survey' LIKE '%E%' THEN 'E' ELSE '' END,
  'surveyRecap', 'V',
  'surveyMention', 'V',
  'surveyAnswers', 'V' || CASE WHEN "permissions"->>'survey' LIKE '%E%' THEN 'E' ELSE '' END
)
WHERE "permissions"->>'survey' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'reviewsKpi', 'V',
  'reviewsTarget', 'V' || CASE WHEN "permissions"->>'reviews' LIKE '%X%' THEN 'X' ELSE '' END,
  'reviewsList', 'V' || CASE WHEN "permissions"->>'reviews' LIKE '%E%' THEN 'E' ELSE '' END || CASE WHEN "permissions"->>'reviews' LIKE '%X%' THEN 'X' ELSE '' END,
  'reviewsMention', 'V'
)
WHERE "permissions"->>'reviews' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'historyMonth', 'V',
  'historyCategory', 'V',
  'historyHandler', 'V',
  'historyTreatment', 'V',
  'historyList', 'V'
)
WHERE "permissions"->>'history' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'raportKpi', 'V',
  'raportTable', 'V' || CASE WHEN "permissions"->>'raport' LIKE '%E%' THEN 'E' ELSE '' END,
  'raportSpv', 'V'
)
WHERE "permissions"->>'raport' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'insKpi', 'V',
  'insIssues', 'V',
  'insPsi', 'V',
  'insTreat', 'V',
  'insFeedback', 'V',
  'insSoa', 'V' || CASE WHEN "permissions"->>'insights' LIKE '%X%' THEN 'X' ELSE '' END,
  'insNps', 'V' || CASE WHEN "permissions"->>'insights' LIKE '%X%' THEN 'X' ELSE '' END,
  'insSop', 'V' || CASE WHEN "permissions"->>'perf' LIKE '%E%' THEN 'E' ELSE '' END || CASE WHEN "permissions"->>'insights' LIKE '%X%' THEN 'X' ELSE '' END,
  'insRefund', 'V' || CASE WHEN "permissions"->>'insights' LIKE '%X%' THEN 'X' ELSE '' END,
  'insVoucher', 'V' || CASE WHEN "permissions"->>'insights' LIKE '%X%' THEN 'X' ELSE '' END
)
WHERE "permissions"->>'insights' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'kbBoard', 'V'
)
WHERE "permissions"->>'kb' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'rolesPolicy', 'V' || CASE WHEN "permissions"->>'roles' LIKE '%E%' THEN 'E' ELSE '' END
)
WHERE "permissions"->>'roles' LIKE '%V%';--> statement-breakpoint
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object(
  'taxUnits', 'V' || CASE WHEN "permissions"->>'tax' LIKE '%C%' THEN 'C' ELSE '' END || CASE WHEN "permissions"->>'tax' LIKE '%E%' THEN 'E' ELSE '' END || CASE WHEN "permissions"->>'tax' LIKE '%D%' THEN 'D' ELSE '' END,
  'taxTree', 'V' || CASE WHEN "permissions"->>'tax' LIKE '%C%' THEN 'C' ELSE '' END || CASE WHEN "permissions"->>'tax' LIKE '%E%' THEN 'E' ELSE '' END || CASE WHEN "permissions"->>'tax' LIKE '%D%' THEN 'D' ELSE '' END
)
WHERE "permissions"->>'tax' LIKE '%V%';--> statement-breakpoint
-- Google integrations were open to whoever may edit roles; they are now a menu of their own.
UPDATE "roles"
SET "permissions" = "permissions" || jsonb_build_object('integ', 'V', 'integChat', 'V', 'integPlaces', 'V', 'integGbp', 'V')
WHERE "permissions"->>'roles' LIKE '%V%' AND "permissions"->>'roles' LIKE '%E%';
