CREATE TABLE `series` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `series_user_name_uidx` ON `series` (`user_id`,`name`);--> statement-breakpoint
ALTER TABLE `book` ADD `series_id` text REFERENCES series(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `book` ADD `series_position` integer;