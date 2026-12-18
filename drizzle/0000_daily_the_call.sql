CREATE TABLE `devices` (
	`device_id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`building` text NOT NULL,
	`room` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` text NOT NULL,
	`stream_id` text NOT NULL,
	`seq` integer NOT NULL,
	`event_id` text NOT NULL,
	`source_mode` text NOT NULL,
	`raw_sample` text NOT NULL,
	`wire_value` integer NOT NULL,
	`value_unverified` integer DEFAULT 1 NOT NULL,
	`device_time_text` text,
	`host_received_at` text NOT NULL,
	`server_received_at` text NOT NULL,
	`signature_verified` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_stream_seq_unique` ON `events` (`device_id`,`stream_id`,`seq`);--> statement-breakpoint
CREATE INDEX `events_device_received_idx` ON `events` (`device_id`,`host_received_at`);--> statement-breakpoint
CREATE INDEX `events_device_source_idx` ON `events` (`device_id`,`source_mode`);--> statement-breakpoint
CREATE TABLE `ingest_stats` (
	`device_id` text NOT NULL,
	`stream_id` text NOT NULL,
	`accepted` integer DEFAULT 0 NOT NULL,
	`duplicates` integer DEFAULT 0 NOT NULL,
	`rejected` integer DEFAULT 0 NOT NULL,
	`last_rejected_reason` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`device_id`, `stream_id`)
);
--> statement-breakpoint
CREATE TABLE `replay_checkpoints` (
	`device_id` text NOT NULL,
	`stream_id` text NOT NULL,
	`last_seq` integer DEFAULT 0 NOT NULL,
	`last_event_id` text,
	`source_mode` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`device_id`, `stream_id`)
);
