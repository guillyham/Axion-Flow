-- Favourite boards (★ in the board switcher): each person's own, listed first there. The rows go
-- with the board or the person.
CREATE TABLE `board_favourites` (
	`user_id` char(26) NOT NULL,
	`board_id` char(26) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `board_favourites_user_id_board_id_pk` PRIMARY KEY(`user_id`,`board_id`)
);
--> statement-breakpoint
ALTER TABLE `board_favourites` ADD CONSTRAINT `board_favourites_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `board_favourites` ADD CONSTRAINT `board_favourites_board_id_boards_id_fk` FOREIGN KEY (`board_id`) REFERENCES `boards`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `board_favourites_board_id_idx` ON `board_favourites` (`board_id`);