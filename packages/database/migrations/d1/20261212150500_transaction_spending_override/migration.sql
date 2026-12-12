ALTER TABLE `transactions` ADD COLUMN `spending_override` text CONSTRAINT "transactions_spending_override_check" CHECK("spending_override" IS NULL OR "spending_override" IN ('business', 'personal'));
