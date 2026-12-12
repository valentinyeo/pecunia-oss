ALTER TABLE `transactions` ADD COLUMN `research_status` text DEFAULT 'none' NOT NULL CONSTRAINT "transactions_research_status_check" CHECK("research_status" IN ('none', 'requested', 'resolved'));
--> statement-breakpoint
ALTER TABLE `transactions` ADD COLUMN `research_summary` text;
--> statement-breakpoint
ALTER TABLE `transactions` ADD COLUMN `researched_at` integer CONSTRAINT "transactions_researched_at_integer_check" CHECK("researched_at" IS NULL OR (typeof("researched_at") = 'integer' AND "researched_at" BETWEEN -9007199254740991 AND 9007199254740991));
--> statement-breakpoint
ALTER TABLE `transactions` ADD COLUMN `merchant_url` text;
--> statement-breakpoint
ALTER TABLE `payees` ADD COLUMN `website_url` text;
