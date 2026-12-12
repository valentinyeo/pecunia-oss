CREATE TABLE `invoice_needs_human` (
	`transaction_id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`blocker_kind` text NOT NULL,
	`action_note` text NOT NULL,
	`portal_url` text,
	`flagged_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_invoice_needs_human_tx` FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON DELETE cascade,
	CONSTRAINT "invoice_needs_human_blocker_kind_check" CHECK("blocker_kind" IN ('captcha_gate', 'sms_2fa', 'login_missing', 'account_suspended', 'ask_contractor', 'in_store_or_rent', 'tos_accept'))
);
--> statement-breakpoint
CREATE INDEX `invoice_needs_human_profile_idx` ON `invoice_needs_human` (`profile_id`);
