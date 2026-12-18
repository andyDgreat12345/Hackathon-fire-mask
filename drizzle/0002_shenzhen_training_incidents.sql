CREATE TABLE `shenzhen_actions` (
	`incident_id` text NOT NULL,
	`action` text NOT NULL,
	`occurred_at` text NOT NULL,
	PRIMARY KEY(`incident_id`, `action`),
	FOREIGN KEY (`incident_id`) REFERENCES `shenzhen_incidents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `shenzhen_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`scenario` text NOT NULL,
	`opened_at` text NOT NULL,
	`evidence` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `shenzhen_incidents_owner_opened_idx` ON `shenzhen_incidents` (`owner`,`opened_at`);