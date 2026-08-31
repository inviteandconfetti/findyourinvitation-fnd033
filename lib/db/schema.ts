import { integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core"

export const rsvps = pgTable("rsvps", {
  id: serial("id").primaryKey(),
  guestName: text("guest_name").notNull(),
  guestNameLower: text("guest_name_lower").notNull().unique(),
  status: text("status").notNull(),
  attendingCount: integer("attending_count").notNull().default(0),
  guestNames: text("guest_names").notNull().default(""),
  dietaryNotes: text("dietary_notes").notNull().default(""),
  message: text("message").notNull().default(""),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
})

export type Rsvp = typeof rsvps.$inferSelect
