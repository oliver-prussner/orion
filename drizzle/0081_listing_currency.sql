-- A company saved from a look whose price came from its US-traded shares took that price's currency (D-179). Its own
-- exchange trades in the usual one. London has dollar and euro lines, and Toronto marks its dollar lines with .U, so those stay.
-- Only where no price, trade or valuation rests on it yet.
UPDATE "securities" s SET "currency" = e."currency", "updated_at" = now()
FROM "exchanges" e
WHERE e."id" = s."exchange_id" AND e."code" IN ('TSX', 'TSXV', 'XETRA', 'STO', 'HEL') AND s."currency" <> e."currency" AND s."ticker" NOT LIKE '%.U'
  AND NOT EXISTS (SELECT 1 FROM "prices_daily" p WHERE p."security_id" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "transactions" t WHERE t."security_id" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "valuation_versions" v WHERE v."security_id" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "valuation_drafts" d WHERE d."security_id" = s."id");
