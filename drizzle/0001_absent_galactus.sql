CREATE TABLE `device_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` text NOT NULL,
	`stream_id` text NOT NULL,
	`seq` integer NOT NULL,
	`source_mode` text NOT NULL,
	`raw_sample` text,
	`wire_value` integer,
	`value_unverified` integer DEFAULT 1 NOT NULL,
	`sensor_state` text NOT NULL,
	`sensor_status` integer,
	`sensor_part_id` integer,
	`firmware_version` text NOT NULL,
	`host_received_at` text NOT NULL,
	`server_received_at` text NOT NULL,
	`uptime_ms` integer NOT NULL,
	`dropped_reports` integer NOT NULL,
	`signed_payload` text NOT NULL,
	`signature_verified` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_reports_stream_seq_unique` ON `device_reports` (`device_id`,`stream_id`,`seq`);--> statement-breakpoint
CREATE INDEX `device_reports_device_received_idx` ON `device_reports` (`device_id`,`server_received_at`);