ALTER TABLE `subscriptions` ADD COLUMN `service_key` text DEFAULT '' NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS `subscriptions_payee_idx`;
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_payee_idx` ON `subscriptions` (`profile_id`,`payee_id`,`service_key`);
