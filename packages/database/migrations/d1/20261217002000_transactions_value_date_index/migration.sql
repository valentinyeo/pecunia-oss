CREATE INDEX IF NOT EXISTS `transactions_profile_value_date_idx` ON `transactions` (`profile_id`,"value_date" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invoice_documents_profile_tx_idx` ON `invoice_documents` (`profile_id`,`transaction_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `invoice_exceptions_profile_tx_idx` ON `invoice_exceptions` (`profile_id`,`transaction_id`);
