ALTER TABLE `provider_accounts` ADD COLUMN `balance_minor` integer CONSTRAINT "provider_accounts_balance_minor_integer_check" CHECK("balance_minor" IS NULL OR (typeof("balance_minor") = 'integer' AND "balance_minor" BETWEEN -9007199254740991 AND 9007199254740991));
--> statement-breakpoint
ALTER TABLE `provider_accounts` ADD COLUMN `balance_currency` text CONSTRAINT "provider_accounts_balance_currency_code_check" CHECK("balance_currency" IS NULL OR (typeof("balance_currency") = 'text' AND length("balance_currency") = 3 AND instr("balance_currency", char(0)) = 0 AND "balance_currency" GLOB '[A-Z][A-Z][A-Z]'));
--> statement-breakpoint
ALTER TABLE `provider_accounts` ADD COLUMN `balance_updated_at` integer CONSTRAINT "provider_accounts_balance_updated_at_integer_check" CHECK("balance_updated_at" IS NULL OR (typeof("balance_updated_at") = 'integer' AND "balance_updated_at" BETWEEN -9007199254740991 AND 9007199254740991));
