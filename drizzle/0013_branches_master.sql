-- Branch master data from "List cabang migrasi.xlsx": 70 branches in 14 areas.
-- A branch that is already here under the same name (or its former name) becomes the new one in place,
-- so its cases, reviews, surveys and users stay attached. The other old branches are deleted; one
-- that still has data is set inactive instead, because deleting it would mean deleting that data.
-- An empty database is left alone: the seed holds the same list.
DO $$
DECLARE
  n record;
  old_id uuid;
  new_area uuid;
  new_code text;
  i int;
  fk record;
  used boolean;
  kept uuid[] := '{}';
  added text[] := '{}';
  updated text[] := '{}';
  deleted text[] := '{}';
  inactive text[] := '{}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "branches") THEN
    RETURN;
  END IF;

  CREATE TEMP TABLE "new_branches" ("pos" serial, "code" text, "name" text, "area" text, "tier" text, "former" text) ON COMMIT DROP;
  INSERT INTO "new_branches" ("code", "name", "area", "tier", "former") VALUES
    ('PBB', 'Pondok Bambu', 'Jakarta Timur', 'Luxury', NULL),
    ('KMG', 'Kemang', 'Jaksel - Cinere', 'Luxury', NULL),
    ('DPK', 'Depok', 'Depok - Ps Minggu', 'Luxury', NULL),
    ('CPT', 'Cipete', 'Jaksel - Cinere', 'Luxury', NULL),
    ('GRV', 'Greenville', 'Jakarta Barat', 'Luxury', NULL),
    ('MOI', 'MOI Kelapa Gading', 'Sunter - Gading - HI', 'Premiere', NULL),
    ('BKS', 'Bekasi', 'Bekasi', 'Luxury', NULL),
    ('PIK', 'Pantai Indah Kapuk', 'PIK - Muara Karang', 'Premiere', NULL),
    ('BTR', 'Bintaro', 'Bintaro - Tangsel', 'Luxury', NULL),
    ('BGR', 'Bogor', 'Bogor', 'Luxury', NULL),
    ('KNG', 'Kuningan', 'Jaksel - Cinere', 'Premiere', NULL),
    ('BSD', 'BSD', 'Serpong BSD - Alsut', 'Luxury', NULL),
    ('BDG', 'Bandung', 'Bandung', 'Luxury', 'Bandung Gatsu'),
    ('SNT', 'Sunter', 'Sunter - Gading - HI', 'Premiere', NULL),
    ('GSP', 'Gading Serpong', 'Serpong BSD - Alsut', 'Luxury', NULL),
    ('CBR', 'Cibubur', 'Jakarta Timur', 'Luxury', NULL),
    ('BST', 'Bandung Setrasari', 'Bandung', 'Premiere', NULL),
    ('HRI', 'Harapan Indah', 'Sunter - Gading - HI', 'Premiere', NULL),
    ('CNR', 'Cinere', 'Jaksel - Cinere', 'Luxury', NULL),
    ('SBY', 'Surabaya', 'CKR-KRW - Jawa Bali', 'Premiere', NULL),
    ('KGB', 'Kelapa Gading Boulevard', 'Sunter - Gading - HI', 'Premiere', NULL),
    ('CKR', 'Cikarang', 'CKR-KRW - Jawa Bali', 'Premiere', NULL),
    ('SMG', 'Semarang', 'CKR-KRW - Jawa Bali', 'Premiere', NULL),
    ('GWS', 'Grand Wisata', 'Bekasi', 'Premiere', NULL),
    ('BGB', 'Bogor Baru', 'Bogor', 'Premiere', NULL),
    ('TGC', 'Tangerang City', 'Tangerang - Karawaci', 'Premiere', NULL),
    ('RWM', 'Rawamangun', 'Jakarta Timur', 'Premiere', NULL),
    ('TPL', 'Taman Palem', 'Jakarta Barat', 'Premiere', NULL),
    ('KRG', 'Karawang', 'CKR-KRW - Jawa Bali', 'New 2024', NULL),
    ('CPU', 'Ciputat', 'Bintaro - Tangsel', 'New 2024', NULL),
    ('SHS', 'Shila Sawangan', 'Depok - Ps Minggu', 'Premiere', NULL),
    ('CWG', 'Cawang', 'Jakarta Timur', 'New 2024', NULL),
    ('TMI', 'Pondok Gede (Taman Mini)', 'Jakarta Timur', 'New 2024', 'Taman Mini'),
    ('PPG', 'Puri Pesanggrahan', 'Jakarta Barat', 'Premiere', NULL),
    ('CLD', 'Ciledug', 'Bintaro - Tangsel', 'New 2024', NULL),
    ('JGK', 'Jagakarsa', 'Jaksel - Cinere', 'New 2024', NULL),
    ('BLI', 'Bali', 'CKR-KRW - Jawa Bali', 'Premiere', NULL),
    ('GLK', 'Green Lake', 'Jakarta Barat', 'New 2024', NULL),
    ('BMK', 'Bandung Mekarwangi', 'Bandung', 'New 2024', NULL),
    ('BKT', 'Bekasi Timur', 'Bekasi', 'New 2024', NULL),
    ('KRW', 'Karawaci', 'Tangerang - Karawaci', 'New 2024', NULL),
    ('MRK', 'Muara Karang', 'PIK - Muara Karang', 'New 2025', NULL),
    ('TBT', 'Tebet', 'Jaksel - Cinere', 'New 2025', NULL),
    ('GDC', 'Depok Lama GDC', 'Depok - Ps Minggu', 'New 2025', NULL),
    ('FXS', 'FX Sudirman', 'Jaksel - Cinere', 'New 2025', NULL),
    ('JOG', 'Jogja Kaliurang', 'CKR-KRW - Jawa Bali', 'New 2025', NULL),
    ('BGT', 'Bogor Tajur', 'Bogor', 'New 2025', NULL),
    ('PIK2', 'Pantai Indah Kapuk 2', 'PIK - Muara Karang', 'New 2025', NULL),
    ('CBN', 'Cibinong', 'Bogor', 'New 2025', NULL),
    ('BT9', 'Bintaro Sektor 9', 'Bintaro - Tangsel', 'New 2025', NULL),
    ('SBM', 'Surabaya Merr', 'CKR-KRW - Jawa Bali', 'New 2025', NULL),
    ('RWB', 'Rawa Buntu', 'Serpong BSD - Alsut', 'New 2025', NULL),
    ('ALS', 'Alam Sutera', 'Serpong BSD - Alsut', 'New 2025', NULL),
    ('GNB', 'Gunung Batu', 'Bogor', 'New 2025', NULL),
    ('GJM', 'Gajah Mada', 'Jakarta Barat', 'New 2025', NULL),
    ('CTG', 'Citra Garden', 'Jakarta Barat', 'New 2025', NULL),
    ('CKP', 'Citra Raya Cikupa', 'Tangerang - Karawaci', 'New 2025', NULL),
    ('SLO', 'Solo', 'CKR-KRW - Jawa Bali', 'New 2025', NULL),
    ('MLG', 'Malang', 'CKR-KRW - Jawa Bali', 'New 2025', NULL),
    ('PLM', 'Palmerah', 'Jakarta Barat', 'New 2025', NULL),
    ('SMB', 'Summarecon Bekasi', 'Bekasi', 'New 2025', NULL),
    ('CRB', 'Cirebon', 'CKR-KRW - Jawa Bali', 'New 2025', NULL),
    ('PSM', 'Pasar Minggu', 'Depok - Ps Minggu', 'New 2026', NULL),
    ('API', 'Arteri Pondok Indah', 'Jaksel - Cinere', 'New 2026', NULL),
    ('KBS', 'The Grove Kebon Sirih', 'Jakarta Pusat', 'New 2026', 'Kebon Sirih'),
    ('KTW', 'Kota Wisata', 'Bekasi', 'New 2026', NULL),
    ('AGR', 'Agora Mall', 'Jakarta Pusat', 'New 2026', NULL),
    ('KBP', 'Bandung KBP', 'Bandung', 'New 2026', NULL),
    ('SPM', 'Sawangan Pancoran Mas', 'Depok - Ps Minggu', 'New 2026', NULL),
    ('BKB', 'Bekasi Kota Bintang', 'Bekasi', 'New 2026', NULL);

  INSERT INTO "areas" ("name") SELECT DISTINCT "area" FROM "new_branches" ON CONFLICT ("name") DO NOTHING;

  -- 1. Existing branches: exact names first, then former names.
  CREATE TEMP TABLE "matched" ("pos" int PRIMARY KEY, "id" uuid UNIQUE) ON COMMIT DROP;
  FOR n IN
    SELECT b."pos", k."name", k."rank" FROM "new_branches" b
    CROSS JOIN LATERAL (VALUES (b."name", 1), (b."former", 2)) AS k ("name", "rank")
    WHERE k."name" IS NOT NULL ORDER BY k."rank", b."pos"
  LOOP
    SELECT b."id" INTO old_id FROM "branches" b
    WHERE lower(regexp_replace(trim(b."name"), '^audy dental\s+', '', 'i')) = lower(n."name")
      AND b."id" NOT IN (SELECT "id" FROM "matched")
    ORDER BY b."active" DESC, b."created_at" LIMIT 1;
    IF old_id IS NOT NULL THEN
      INSERT INTO "matched" VALUES (n."pos", old_id) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;

  FOR n IN SELECT b.*, m."id" FROM "new_branches" b JOIN "matched" m ON m."pos" = b."pos" ORDER BY b."pos" LOOP
    SELECT "id" INTO new_area FROM "areas" WHERE "name" = n."area";
    UPDATE "branches" SET "name" = n."name", "area_id" = new_area, "tier" = n."tier", "active" = true WHERE "id" = n."id";
    kept := kept || n."id";
    updated := updated || n."name";
  END LOOP;

  -- 2. Old branches that are not in the list.
  FOR n IN SELECT "id", "name" FROM "branches" WHERE NOT ("id" = ANY (kept)) LOOP
    used := false;
    FOR fk IN
      SELECT c.conrelid::regclass AS tbl, a.attname AS col FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = '"branches"'::regclass
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', fk.tbl, fk.col) INTO used USING n."id";
      EXIT WHEN used;
    END LOOP;
    IF used THEN
      UPDATE "branches" SET "active" = false WHERE "id" = n."id";
      inactive := inactive || n."name";
    ELSE
      DELETE FROM "branches" WHERE "id" = n."id";
      deleted := deleted || n."name";
    END IF;
  END LOOP;

  -- 3. The rest of the list. A code that is taken gets a number.
  FOR n IN SELECT * FROM "new_branches" WHERE "pos" NOT IN (SELECT "pos" FROM "matched") ORDER BY "pos" LOOP
    new_code := n."code";
    i := 2;
    WHILE EXISTS (SELECT 1 FROM "branches" WHERE "code" = new_code) LOOP
      new_code := n."code" || '-' || i;
      i := i + 1;
    END LOOP;
    SELECT "id" INTO new_area FROM "areas" WHERE "name" = n."area";
    INSERT INTO "branches" ("code", "name", "area_id", "tier") VALUES (new_code, n."name", new_area, n."tier");
    added := added || n."name";
  END LOOP;

  -- 4. Old areas nobody uses any more.
  DELETE FROM "areas" a
  WHERE NOT EXISTS (SELECT 1 FROM "branches" b WHERE b."area_id" = a."id")
    AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."area_id" = a."id");

  INSERT INTO "audit_log" ("action", "entity", "detail")
  VALUES ('branches.migrate', 'branch', jsonb_build_object('updated', updated, 'added', added, 'deleted', deleted, 'inactive', inactive));
END $$;
