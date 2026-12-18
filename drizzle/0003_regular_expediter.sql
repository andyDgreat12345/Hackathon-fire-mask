CREATE TABLE `fm_ops_building_evidence` (
	`import_id` text NOT NULL,
	`owner` text NOT NULL,
	`building_id` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`import_id`, `building_id`),
	FOREIGN KEY (`import_id`) REFERENCES `fm_ops_imports`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fm_ops_building_owner` ON `fm_ops_building_evidence` (`owner`,`building_id`);--> statement-breakpoint
CREATE TABLE `fm_ops_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`kind` text NOT NULL,
	`filename` text NOT NULL,
	`digest` text NOT NULL,
	`created_at` text NOT NULL,
	`row_count` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fm_ops_import_owner` ON `fm_ops_imports` (`owner`,`created_at`);--> statement-breakpoint
CREATE TABLE `fm_ops_audit` (
	`incident_id` text NOT NULL,
	`revision` integer NOT NULL,
	`owner` text NOT NULL,
	`action` text NOT NULL,
	`note` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`incident_id`, `revision`),
	FOREIGN KEY (`incident_id`) REFERENCES `fm_ops_incidents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `fm_ops_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`building_id` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`digest` text NOT NULL,
	`object_key` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fm_ops_document_owner` ON `fm_ops_documents` (`owner`,`building_id`);--> statement-breakpoint
CREATE TABLE `fm_ops_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`building_id` text NOT NULL,
	`title` text NOT NULL,
	`source_mode` text NOT NULL,
	`status` text NOT NULL,
	`revision` integer NOT NULL,
	`floor_text` text,
	`note` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `fm_ops_incident_owner` ON `fm_ops_incidents` (`owner`,`updated_at`);--> statement-breakpoint
CREATE TABLE `fm_ops_source_snapshots` (
	`source_id` text PRIMARY KEY NOT NULL,
	`fetched_at` text NOT NULL,
	`observed_at` text,
	`payload` text NOT NULL,
	`digest` text NOT NULL
);
