CREATE TABLE IF NOT EXISTS `triage_dismissals` (
  `case_id` text PRIMARY KEY NOT NULL,
  `dismissed_at` integer NOT NULL,
  CONSTRAINT `triage_dismissals_case_id_check`
    CHECK(typeof(`case_id`) = 'text' AND length(trim(`case_id`)) > 0 AND length(`case_id`) <= 200),
  CONSTRAINT `triage_dismissals_dismissed_at_check`
    CHECK(typeof(`dismissed_at`) = 'integer' AND `dismissed_at` BETWEEN -9007199254740991 AND 9007199254740991)
);
