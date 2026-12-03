CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`actor` text NOT NULL,
	`occurred_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_audit_entries_entity` ON `audit_entries` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `ix_audit_entries_occurred_at` ON `audit_entries` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `items` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`supplier_id` integer NOT NULL,
	`unit_cost` real NOT NULL,
	`lead_time_days` integer NOT NULL,
	`minimum_order` integer NOT NULL,
	`order_multiple` integer NOT NULL,
	`usage_days` integer NOT NULL,
	`cover_days` integer NOT NULL,
	`service_level` integer NOT NULL,
	`fixed_safety_stock` integer,
	`on_hand` integer NOT NULL,
	`is_low` integer NOT NULL,
	`is_out` integer NOT NULL,
	`is_active` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_items_code` ON `items` (`code`);--> statement-breakpoint
CREATE INDEX `ix_items_supplier` ON `items` (`supplier_id`);--> statement-breakpoint
CREATE TABLE `purchase_order_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`quantity` integer NOT NULL,
	`unit_cost` real NOT NULL,
	`received` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_purchase_order_lines_order_item` ON `purchase_order_lines` (`order_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `ix_purchase_order_lines_item` ON `purchase_order_lines` (`item_id`);--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`number` text NOT NULL,
	`supplier_id` integer NOT NULL,
	`status` text NOT NULL,
	`ordered_on` text NOT NULL,
	`promised_on` text NOT NULL,
	`expected_on` text NOT NULL,
	`completed_on` text,
	`overdue_reported` integer NOT NULL,
	`close_reason` text,
	`ordered_by` text NOT NULL,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_purchase_orders_number` ON `purchase_orders` (`number`);--> statement-breakpoint
CREATE INDEX `ix_purchase_orders_supplier` ON `purchase_orders` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `ix_purchase_orders_status_expected` ON `purchase_orders` (`status`,`expected_on`);--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`item_id` integer NOT NULL,
	`kind` text NOT NULL,
	`quantity` integer NOT NULL,
	`balance` integer NOT NULL,
	`note` text,
	`order_id` integer,
	`date` text NOT NULL,
	`reversal_of` integer,
	`is_reversed` integer NOT NULL,
	`recorded_by` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_id`) REFERENCES `purchase_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_stock_movements_item_date` ON `stock_movements` (`item_id`,`date`);--> statement-breakpoint
CREATE INDEX `ix_stock_movements_order` ON `stock_movements` (`order_id`);--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`is_active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_suppliers_code` ON `suppliers` (`code`);