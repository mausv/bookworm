ALTER TABLE `vocab_entry` ADD `due_at` integer;--> statement-breakpoint
ALTER TABLE `vocab_entry` ADD `interval_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `vocab_entry` ADD `ease` real DEFAULT 2.5 NOT NULL;--> statement-breakpoint
UPDATE `vocab_entry` SET `interval_days` = 21, `due_at` = coalesce(
  (SELECT max(`created_at`) FROM `quiz_attempt` WHERE `vocab_id` = `vocab_entry`.`id`),
  cast(unixepoch('subsecond') * 1000 as integer)
) + 21 * 86400000 WHERE `status` = 'known';--> statement-breakpoint
UPDATE `vocab_entry` SET `interval_days` = 1, `due_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `status` = 'learning';
