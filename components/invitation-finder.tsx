"use client"

import { useEffect, useState, type CSSProperties } from "react"
import { useRouter } from "next/navigation"
import { submitRsvp as submitRsvpAction, getRsvpByName } from "@/app/actions/rsvp"

// The Google Sheet supplies the event config (first tab) and the guest list
// ("Guest List" tab). RSVP responses are stored in the Neon database.
//
// To point this app at a different wedding, set NEXT_PUBLIC_SHEET_ID to either
// the new sheet's full URL or just its ID. If unset, it falls back to the
// original sheet below, so duplicating the project only requires that one var.
const DEFAULT_SHEET_ID = "11pquotifG1FU8RfX1wkiR0y3B6DDJBeo"

// Accept a full Google Sheets URL or a bare ID and always return the bare ID.
function resolveSheetId(input: string | undefined): string {
  const raw = (input || "").trim()
  if (!raw) return DEFAULT_SHEET_ID
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)
  return match ? match[1] : raw
}

const SHEET_ID = resolveSheetId(process.env.NEXT_PUBLIC_SHEET_ID)
// The first tab holds the event config as key/value rows. The default CSV export
// returns it cleanly (gviz mangles the merged header cells).
const CONFIG_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv`
const GUEST_LIST_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=Guest%20List`

type EventConfig = {
  name: string
  date: string
  location: string
  time: string
  deadline: string
  textColor: string
  bgColor: string
}

type GuestList = Record<string, string>

type GuestResponse = {
  status: string
  count: string
  guestNames: string
  dietary: string
  message: string
  submittedAt: string
}

type FoundGuest = {
  name: string
  allotted: number
  status: string
  existing: GuestResponse | null
}

// CSV parser that respects quoted fields (values may contain commas)
function parseCSVRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += c
      }
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ",") {
      row.push(field)
      field = ""
    } else if (c === "\n") {
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else if (c !== "\r") {
      field += c
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// Config tab: key/value rows like [ "", "Date", "9/26/2027", "" ]
// Column index 1 = key, index 2 = value.
function parseConfig(text: string): EventConfig {
  const rows = parseCSVRows(text)
  const map: Record<string, string> = {}
  for (const r of rows) {
    const key = (r[1] || "").trim().toLowerCase()
    const value = (r[2] || "").trim()
    if (key) map[key] = value
  }
  return {
    name: map["name"] || "",
    date: formatLongDate(map["date"]),
    location: map["location"] || "",
    time: map["time"] || "",
    deadline: formatLongDate(map["rsvp deadline"]),
    textColor: normalizeHex(map["text hex color"]),
    bgColor: normalizeHex(map["background hex color"]),
  }
}

// Turn a sheet date like "9/26/2027" or "2027-09-26" into "September 26, 2027".
// Leaves any unrecognized value untouched so custom text still shows as-is.
function formatLongDate(value?: string): string {
  if (!value) return ""
  const raw = value.trim()
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ]

  // M/D/YYYY or M-D-YYYY
  let m = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (m) {
    const month = Number.parseInt(m[1], 10)
    const day = Number.parseInt(m[2], 10)
    let year = Number.parseInt(m[3], 10)
    if (year < 100) year += 2000
    if (month >= 1 && month <= 12) return `${months[month - 1]} ${day}, ${year}`
  }

  // YYYY-MM-DD (ISO)
  m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) {
    const year = Number.parseInt(m[1], 10)
    const month = Number.parseInt(m[2], 10)
    const day = Number.parseInt(m[3], 10)
    if (month >= 1 && month <= 12) return `${months[month - 1]} ${day}, ${year}`
  }

  return raw
}

// Accept "#000000", "000000", or empty; return a valid CSS hex or ""
function normalizeHex(value?: string): string {
  if (!value) return ""
  const v = value.trim().replace(/^#/, "")
  if (/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v)) return `#${v}`
  return ""
}

// Guest List tab: [ "", "Guest Name", "Seats Reserved" ] with a header row
function parseGuestList(text: string): GuestList {
  const rows = parseCSVRows(text)
  const list: GuestList = {}
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    const name = (r[1] || "").trim()
    const seats = (r[2] || "").trim()
    if (name) list[name] = seats || "1"
  }
  return list
}

function statusLabel(status: string): { label: string; tone: "pending" | "yes" | "no" } {
  const s = status.toLowerCase()
  if (/attend|accept|yes|coming|confirm/.test(s)) return { label: "Attending", tone: "yes" }
  if (/decline|not|no|regret|cancel/.test(s)) return { label: "Not attending", tone: "no" }
  return { label: "Not yet answered", tone: "pending" }
}

export function InvitationFinder() {
  const router = useRouter()
  const [config, setConfig] = useState<EventConfig | null>(null)
  const [guests, setGuests] = useState<GuestList>({})
  const [query, setQuery] = useState("")
  const [notFound, setNotFound] = useState<string | null>(null)
  const [found, setFound] = useState<FoundGuest | null>(null)
  const [modal, setModal] = useState<null | "help" | "details">(null)
  const [looking, setLooking] = useState(false)
  const [saving, setSaving] = useState(false)

  // RSVP form state
  const [attending, setAttending] = useState<null | boolean>(null)
  const [partySize, setPartySize] = useState(1)
  const [guestNames, setGuestNames] = useState("")
  const [dietary, setDietary] = useState("")
  const [message, setMessage] = useState("")
  const [submitted, setSubmitted] = useState<null | { name: string; attending: boolean; partySize: number }>(null)

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const [configRes, guestRes] = await Promise.all([fetch(CONFIG_URL), fetch(GUEST_LIST_URL)])
        if (!guestRes.ok) throw new Error("Network response was not ok")
        const guestCsv = await guestRes.text()
        const parsedGuests = parseGuestList(guestCsv)

        let parsedConfig: EventConfig | null = null
        if (configRes.ok) {
          parsedConfig = parseConfig(await configRes.text())
        }

        if (!active) return

        if (parsedConfig) setConfig(parsedConfig)
        setGuests(parsedGuests)

        try {
          localStorage.setItem("invitationGuestList", JSON.stringify(parsedGuests))
          if (parsedConfig) localStorage.setItem("invitationConfig", JSON.stringify(parsedConfig))
        } catch {}
      } catch (err) {
        console.log("[v0] Error loading guest data:", err)
        const backup = typeof window !== "undefined" ? localStorage.getItem("invitationGuestList") : null
        const configBackup = typeof window !== "undefined" ? localStorage.getItem("invitationConfig") : null
        if (backup && active) {
          try {
            setGuests(JSON.parse(backup))
            if (configBackup) setConfig(JSON.parse(configBackup))
          } catch {}
        }
      }
    }

    load()
    const interval = setInterval(load, 30000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [])

  const names = Object.keys(guests)

  function resetRsvp() {
    setAttending(null)
    setPartySize(1)
    setGuestNames("")
    setDietary("")
    setMessage("")
  }

  async function findInvitation(name = query) {
    const trimmed = name.trim()
    setNotFound(null)
    setFound(null)
    setSubmitted(null)
    resetRsvp()

    if (!trimmed) {
      setNotFound("Please enter your name.")
      return
    }

    // Hidden host shortcut: typing "admin" opens the responses page
    if (trimmed.toLowerCase() === "admin") {
      router.push("/admin")
      return
    }

    let value = guests[trimmed]
    let matchedName = trimmed
    if (value === undefined) {
      const key = names.find((n) => n.toLowerCase() === trimmed.toLowerCase())
      if (key) {
        value = guests[key]
        matchedName = key
      }
    }

    if (value === undefined) {
      setNotFound("We couldn't find that name. Please check the spelling or ask your host.")
      return
    }

    const allotted = Math.max(1, Number.parseInt(value, 10) || 1)
    setLooking(true)

    // Fetch this guest's saved response from the database
    let existing: GuestResponse | null = null
    try {
      const row = await getRsvpByName(matchedName)
      if (row) {
        existing = {
          status: row.status,
          count: String(row.attendingCount ?? 0),
          guestNames: row.guestNames ?? "",
          dietary: row.dietaryNotes ?? "",
          message: row.message ?? "",
          submittedAt: row.submittedAt ? new Date(row.submittedAt).toISOString() : "",
        }
      }
    } catch (err) {
      console.log("[v0] lookup response error:", err)
    }

    setLooking(false)
    setFound({ name: matchedName, allotted, status: existing?.status || "", existing })

    // Pre-fill from an existing response, if any
    if (existing) {
      const { tone } = statusLabel(existing.status)
      if (tone === "yes") setAttending(true)
      else if (tone === "no") setAttending(false)
      const c = Number.parseInt(existing.count, 10)
      setPartySize(Math.min(allotted, Math.max(1, Number.isNaN(c) ? allotted : c)))
      setGuestNames(existing.guestNames || "")
      setDietary(existing.dietary || "")
      setMessage(existing.message || "")
    } else {
      setPartySize(allotted)
    }
  }

  async function submitRsvp() {
    if (!found || attending === null || saving) return

    // Only keep the companions' names when bringing more than themselves
    const additionalNames = attending && partySize > 1 ? guestNames.trim() : ""

    setSaving(true)
    const result = await submitRsvpAction({
      name: found.name,
      status: attending ? "Attending" : "Not attending",
      attendingCount: attending ? partySize : 0,
      guestNames: additionalNames,
      dietaryNotes: dietary,
      message,
    })
    setSaving(false)

    if (!result.ok) {
      setNotFound(result.error || "Sorry, we couldn't save your RSVP. Please try again.")
      return
    }

    setSubmitted({ name: found.name, attending, partySize: attending ? partySize : 0 })
  }

  function startOver() {
    setQuery("")
    setFound(null)
    setNotFound(null)
    setSubmitted(null)
    resetRsvp()
  }

  const currentStatus = found ? statusLabel(found.status) : null

  // Adopt the config's text/background hex colors by overriding the theme tokens
  // that every element in the card references (text-foreground, bg-card, etc.)
  const fg = config?.textColor
  const bg = config?.bgColor
  const themeStyle: CSSProperties | undefined =
    fg || bg
      ? ({
          ...(bg && {
            "--background": bg,
            "--card": bg,
            "--popover": bg,
            "--primary-foreground": bg,
          }),
          ...(fg && {
            "--foreground": fg,
            "--card-foreground": fg,
            "--popover-foreground": fg,
            "--primary": fg,
          }),
          ...(fg &&
            bg && {
              "--secondary": `color-mix(in srgb, ${fg} 6%, ${bg})`,
              "--secondary-foreground": fg,
              "--muted-foreground": `color-mix(in srgb, ${fg} 55%, ${bg})`,
              "--border": `color-mix(in srgb, ${fg} 18%, ${bg})`,
              "--input": `color-mix(in srgb, ${fg} 28%, ${bg})`,
            }),
        } as CSSProperties)
      : undefined

  // Apply the background color to the whole page so the card blends in
  useEffect(() => {
    if (!bg || typeof document === "undefined") return
    const prev = document.body.style.backgroundColor
    document.body.style.backgroundColor = bg
    return () => {
      document.body.style.backgroundColor = prev
    }
  }, [bg])

  // When the RSVP form opens, start the view at the top instead of centered
  useEffect(() => {
    if (found && !submitted && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" })
    }
  }, [found, submitted])

  return (
    <div
      className={`premium-card w-full max-w-sm rounded-xl p-6 sm:p-8 ${
        found && !submitted ? "my-4 sm:my-8" : "my-auto"
      }`}
      style={themeStyle}
    >
      <header className="text-center mb-6 mt-2">
        {config?.name && (found || submitted) && (
          <p className="font-serif text-sm italic text-muted-foreground mb-2 text-balance">{config.name}</p>
        )}
        <h1 className="font-serif text-3xl text-foreground font-bold text-balance">
          {submitted ? "Thank You" : found ? "You're Invited" : "Find your Invitation"}
        </h1>
        <div className="mx-auto mt-4 h-px w-12 bg-border" />
      </header>

      {/* Event details shown only after the guest finds their invitation */}
      {found && !submitted && config && (config.date || config.time || config.location || config.deadline) && (
        <dl className="mb-6 grid gap-2 rounded-md bg-secondary px-4 py-4 font-sans text-sm">
          {config.date && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Date</dt>
              <dd className="text-right text-foreground">{config.date}</dd>
            </div>
          )}
          {config.time && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Time</dt>
              <dd className="text-right text-foreground">{config.time}</dd>
            </div>
          )}
          {config.location && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Location</dt>
              <dd className="text-right text-foreground text-balance">{config.location}</dd>
            </div>
          )}
          {config.deadline && (
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 mt-1">
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Please RSVP by</dt>
              <dd className="text-right text-foreground">{config.deadline}</dd>
            </div>
          )}
        </dl>
      )}

      {/* Confirmation screen */}
      {submitted ? (
        <div className="text-center space-y-4">
          <p className="font-serif text-lg text-foreground">
            {submitted.attending ? (
              <>We can&apos;t wait to celebrate with you.</>
            ) : (
              <>We&apos;ll miss you, but thank you for letting us know.</>
            )}
          </p>
          <div className="bg-secondary rounded-md px-4 py-4 text-sm font-sans text-foreground space-y-1">
            <p className="font-medium">{submitted.name}</p>
            <p className="text-muted-foreground">
              {submitted.attending
                ? `Attending${submitted.partySize > 0 ? ` · ${submitted.partySize} ${submitted.partySize === 1 ? "guest" : "guests"}` : ""}`
                : "Not attending"}
            </p>
          </div>
          <p className="font-sans text-xs text-muted-foreground leading-relaxed">
            Your RSVP has been recorded. If you need to make a change, please reach out to your host.
          </p>
          <button
            type="button"
            onClick={startOver}
            className="text-muted-foreground hover:text-foreground font-sans text-xs underline underline-offset-2"
          >
            Submit another RSVP
          </button>
        </div>
      ) : found ? (
        /* RSVP form */
        <div className="space-y-5">
          {/* RSVP status badge */}
          {currentStatus && (
            <div className="flex justify-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-3 py-1 font-sans text-[11px] tracking-wide uppercase text-muted-foreground">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    currentStatus.tone === "yes"
                      ? "bg-primary"
                      : currentStatus.tone === "no"
                        ? "bg-muted-foreground"
                        : "bg-border"
                  }`}
                />
                {currentStatus.label}
              </span>
            </div>
          )}

          <p className="text-center font-sans text-sm text-muted-foreground">
            Hello <span className="text-foreground font-medium">{found.name}</span>,{" "}
            {found.existing ? "you can update your response below." : "will you be joining us?"}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAttending(true)}
              className={`py-2.5 px-3 rounded-md font-sans text-sm border transition-colors ${
                attending === true
                  ? "bg-primary text-primary-foreground border-transparent"
                  : "bg-transparent text-foreground border-border hover:bg-secondary"
              }`}
            >
              Attending
            </button>
            <button
              type="button"
              onClick={() => setAttending(false)}
              className={`py-2.5 px-3 rounded-md font-sans text-sm border transition-colors ${
                attending === false
                  ? "bg-primary text-primary-foreground border-transparent"
                  : "bg-transparent text-foreground border-border hover:bg-secondary"
              }`}
            >
              Not attending
            </button>
          </div>

          {attending && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="block font-sans text-xs tracking-wide uppercase text-muted-foreground">
                  Number of guests
                </label>
                <select
                  value={partySize}
                  onChange={(e) => setPartySize(Number.parseInt(e.target.value, 10))}
                  className="classic-input w-full px-3 py-2.5 text-sm rounded-md focus:outline-none font-sans text-foreground"
                >
                  {Array.from({ length: found.allotted }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "guest" : "guests"}
                    </option>
                  ))}
                </select>
                <p className="font-sans text-[11px] text-muted-foreground">
                  Your invitation includes up to {found.allotted} {found.allotted === 1 ? "guest" : "guests"}.
                </p>
              </div>

              {partySize > 1 && (
                <div className="space-y-1.5">
                  <label className="block font-sans text-xs tracking-wide uppercase text-muted-foreground">
                    Who is coming with you?
                  </label>
                  <textarea
                    value={guestNames}
                    onChange={(e) => setGuestNames(e.target.value)}
                    rows={2}
                    placeholder={`Full names of your ${partySize - 1} additional ${partySize - 1 === 1 ? "guest" : "guests"}`}
                    className="classic-input w-full px-3 py-2.5 text-sm rounded-md focus:outline-none font-sans text-foreground placeholder:text-muted-foreground resize-none"
                  />
                  <p className="font-sans text-[11px] text-muted-foreground">
                    Please list everyone in your party besides yourself.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block font-sans text-xs tracking-wide uppercase text-muted-foreground">
                  Meal / dietary notes
                </label>
                <textarea
                  value={dietary}
                  onChange={(e) => setDietary(e.target.value)}
                  rows={2}
                  placeholder="Allergies, preferences, etc."
                  className="classic-input w-full px-3 py-2.5 text-sm rounded-md focus:outline-none font-sans text-foreground placeholder:text-muted-foreground resize-none"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block font-sans text-xs tracking-wide uppercase text-muted-foreground">
              Message to host
            </label>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={2}
              placeholder="Share a note (optional)"
              className="classic-input w-full px-3 py-2.5 text-sm rounded-md focus:outline-none font-sans text-foreground placeholder:text-muted-foreground resize-none"
            />
          </div>

          <button
            type="button"
            onClick={submitRsvp}
            disabled={attending === null || saving}
            className="classic-button w-full text-primary-foreground font-medium py-2.5 px-4 rounded-md font-sans text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? "Sending..." : found.existing ? "Update RSVP" : "Send RSVP"}
          </button>
          <button
            type="button"
            onClick={startOver}
            className="w-full text-muted-foreground hover:text-foreground font-sans text-xs underline underline-offset-2"
          >
            Not you? Search again
          </button>
        </div>
      ) : (
        /* Name lookup */
        <div className="space-y-3">
          <div className="relative">
            <input
              type="text"
              value={query}
              placeholder="Enter your name"
              aria-label="Enter your name"
              className="classic-input w-full px-3 py-2.5 text-sm rounded-md focus:outline-none font-sans text-foreground placeholder:text-muted-foreground"
              onChange={(e) => {
                setQuery(e.target.value)
                setNotFound(null)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === "Enter") {
                  findInvitation()
                }
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              findInvitation()
            }}
            disabled={looking}
            className="classic-button w-full text-primary-foreground font-medium py-2.5 px-4 rounded-md font-sans text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {looking ? "Searching..." : "Find Invitation"}
          </button>

          {notFound && (
            <div className="text-center font-sans text-sm rounded-md px-3 py-3 text-muted-foreground">{notFound}</div>
          )}
        </div>
      )}

      <div className="mt-8 text-center">
        <div className="flex justify-center items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => setModal("help")}
            className="text-muted-foreground hover:text-foreground font-sans underline underline-offset-2"
          >
            Help
          </button>
          <span className="text-border">•</span>
          <button
            type="button"
            onClick={() => setModal("details")}
            className="text-muted-foreground hover:text-foreground font-sans underline underline-offset-2"
          >
            Details
          </button>
        </div>
      </div>

      {modal && (
        <div
          className="fixed inset-0 bg-foreground/40 flex items-center justify-center z-50 p-4"
          onClick={() => setModal(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-card rounded-xl p-6 w-full max-w-xs shadow-2xl" onClick={(e) => e.stopPropagation()}>
            {modal === "help" ? (
              <>
                <h3 className="font-serif text-lg text-foreground font-semibold text-center mb-4">How to Use</h3>
                <ol className="space-y-3 font-sans text-sm text-foreground">
                  {["Type your full name", "Find your invitation", "Respond to your invitation and send your RSVP"].map(
                    (step, i) => (
                      <li key={i} className="flex items-center gap-3">
                        <span className="bg-primary text-primary-foreground rounded-full w-5 h-5 flex items-center justify-center text-xs font-bold shrink-0">
                          {i + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ),
                  )}
                </ol>
              </>
            ) : (
              <>
                <h3 className="font-serif text-lg text-foreground font-semibold text-center mb-4">
                  {config?.name || "Details"}
                </h3>
                {config && (config.date || config.time || config.location || config.deadline) ? (
                  <dl className="space-y-3 font-sans text-sm">
                    {config.date && (
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Date</dt>
                        <dd className="text-right text-foreground">{config.date}</dd>
                      </div>
                    )}
                    {config.time && (
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Time</dt>
                        <dd className="text-right text-foreground">{config.time}</dd>
                      </div>
                    )}
                    {config.location && (
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Location</dt>
                        <dd className="text-right text-foreground text-balance">{config.location}</dd>
                      </div>
                    )}
                    {config.deadline && (
                      <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
                        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Please RSVP by</dt>
                        <dd className="text-right text-foreground">{config.deadline}</dd>
                      </div>
                    )}
                  </dl>
                ) : (
                  <p className="font-sans text-sm text-muted-foreground text-center leading-relaxed">
                    Enter your name exactly as it appears on your invitation. If you can&apos;t find your name, please
                    reach out to your host for assistance.
                  </p>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => setModal(null)}
              className="classic-button w-full text-primary-foreground font-medium py-2 px-4 rounded-md font-sans text-sm mt-6"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
