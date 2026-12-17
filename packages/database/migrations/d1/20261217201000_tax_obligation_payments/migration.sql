CREATE UNIQUE INDEX IF NOT EXISTS `tax_obligations_profile_id_idx`
  ON `tax_obligations` (`profile_id`, `id`);

CREATE TABLE IF NOT EXISTS `tax_obligation_payments` (
  `id` text PRIMARY KEY NOT NULL,
  `profile_id` text NOT NULL,
  `obligation_id` text NOT NULL,
  `transaction_id` text NOT NULL,
  `allocated_minor` integer NOT NULL,
  `allocated_currency` text NOT NULL,
  `note` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT `fk_tax_obligation_payments_profile_id_profiles_id_fk`
    FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`),
  CONSTRAINT `fk_tax_obligation_payments_obligation_fk`
    FOREIGN KEY (`profile_id`, `obligation_id`)
    REFERENCES `tax_obligations`(`profile_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tax_obligation_payments_transaction_fk`
    FOREIGN KEY (`profile_id`, `transaction_id`)
    REFERENCES `transactions`(`profile_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `tax_obligation_payments_currency_code_check`
    CHECK(typeof(`allocated_currency`) = 'text' AND length(`allocated_currency`) = 3 AND instr(`allocated_currency`, char(0)) = 0 AND `allocated_currency` GLOB '[A-Z][A-Z][A-Z]'),
  CONSTRAINT `tax_obligation_payments_minor_check`
    CHECK(typeof(`allocated_minor`) = 'integer' AND `allocated_minor` > 0 AND `allocated_minor` <= 9007199254740991),
  CONSTRAINT `tax_obligation_payments_created_at_check`
    CHECK(typeof(`created_at`) = 'integer' AND `created_at` BETWEEN -9007199254740991 AND 9007199254740991)
);

CREATE UNIQUE INDEX IF NOT EXISTS `tax_obligation_payments_obligation_tx_idx`
  ON `tax_obligation_payments` (`obligation_id`, `transaction_id`);

CREATE INDEX IF NOT EXISTS `tax_obligation_payments_profile_tx_idx`
  ON `tax_obligation_payments` (`profile_id`, `transaction_id`);
