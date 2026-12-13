CREATE TABLE `engine` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `paper_marks` (
	`day` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `market_sessions` (
	`day` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL
);
