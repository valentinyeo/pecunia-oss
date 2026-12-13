ALTER TABLE `profiles` ADD COLUMN `tax_entity` text CONSTRAINT "profiles_tax_entity_check" CHECK("tax_entity" IS NULL OR "tax_entity" IN ('company', 'sole_trader', 'personal'));
--> statement-breakpoint
UPDATE `profiles` SET `tax_entity` = 'company' WHERE `kind` = 'business' AND (lower(`name`) LIKE '%ltd%' OR lower(`name`) LIKE '%limited%' OR lower(`name`) LIKE '% plc%');
--> statement-breakpoint
UPDATE `profiles` SET `tax_entity` = 'personal' WHERE `kind` = 'personal' AND `tax_entity` IS NULL;
--> statement-breakpoint
UPDATE `profiles` SET `tax_entity` = 'sole_trader' WHERE `kind` = 'business' AND `tax_entity` IS NULL;
