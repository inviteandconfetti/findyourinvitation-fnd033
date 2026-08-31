"use server"

import { db } from "@/lib/db"
import { rsvps, type Rsvp } from "@/lib/db/schema"
import { desc, eq } from "drizzle-orm"

export type RsvpInput = {
  name: string
  status: string
  attendingCount: number
  guestNames: string
  dietaryNotes: string
  message: string
}

// Public: guests submit their RSVP. Upsert by lowercased name so a guest
// re-submitting updates their existing row instead of creating duplicates.
export async function submitRsvp(input: RsvpInput): Promise<{ ok: boolean; error?: string }> {
  const name = (input.name || "").trim()
  if (!name) return { ok: false, error: "Missing name" }

  const status = input.status === "Attending" ? "Attending" : "Not attending"
  const count = status === "Attending" ? Math.max(0, Math.floor(input.attendingCount || 0)) : 0

  try {
    await db
      .insert(rsvps)
      .values({
        guestName: name,
        guestNameLower: name.toLowerCase(),
        status,
        attendingCount: count,
        guestNames: (input.guestNames || "").trim(),
        dietaryNotes: (input.dietaryNotes || "").trim(),
        message: (input.message || "").trim(),
        submittedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: rsvps.guestNameLower,
        set: {
          guestName: name,
          status,
          attendingCount: count,
          guestNames: (input.guestNames || "").trim(),
          dietaryNotes: (input.dietaryNotes || "").trim(),
          message: (input.message || "").trim(),
          submittedAt: new Date(),
        },
      })
    return { ok: true }
  } catch (err) {
    console.log("[v0] submitRsvp error:", err)
    return { ok: false, error: "Could not save RSVP" }
  }
}

// Public: look up a single guest's saved response so the finder can show status
export async function getRsvpByName(name: string): Promise<Rsvp | null> {
  const key = (name || "").trim().toLowerCase()
  if (!key) return null
  try {
    const rows = await db.select().from(rsvps).where(eq(rsvps.guestNameLower, key)).limit(1)
    return rows[0] ?? null
  } catch (err) {
    console.log("[v0] getRsvpByName error:", err)
    return null
  }
}

export type AdminSummary = {
  total: number
  attending: number
  notAttending: number
  totalHeadcount: number
}

// Admin: verify the shared password before returning all responses.
export async function getAllRsvps(
  password: string,
): Promise<{ ok: boolean; rows?: Rsvp[]; summary?: AdminSummary; error?: string }> {
  const expected = process.env.ADMIN_PASSWORD
  if (!expected) return { ok: false, error: "Admin password is not configured." }
  if (password !== expected) return { ok: false, error: "Incorrect password." }

  try {
    const rows = await db.select().from(rsvps).orderBy(desc(rsvps.submittedAt))
    const attending = rows.filter((r) => r.status === "Attending")
    const summary: AdminSummary = {
      total: rows.length,
      attending: attending.length,
      notAttending: rows.length - attending.length,
      totalHeadcount: attending.reduce((sum, r) => sum + (r.attendingCount || 0), 0),
    }
    return { ok: true, rows, summary }
  } catch (err) {
    console.log("[v0] getAllRsvps error:", err)
    return { ok: false, error: "Could not load responses." }
  }
}
