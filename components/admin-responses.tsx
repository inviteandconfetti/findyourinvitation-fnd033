"use client"

import { useState } from "react"
import { getAllRsvps, type AdminSummary } from "@/app/actions/rsvp"
import type { Rsvp } from "@/lib/db/schema"

export function AdminResponses() {
  const [password, setPassword] = useState("")
  const [authed, setAuthed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<Rsvp[]>([])
  const [summary, setSummary] = useState<AdminSummary | null>(null)

  async function unlock() {
    if (!password || loading) return
    setLoading(true)
    setError(null)
    const result = await getAllRsvps(password)
    setLoading(false)
    if (!result.ok) {
      setError(result.error || "Something went wrong.")
      return
    }
    setRows(result.rows || [])
    setSummary(result.summary || null)
    setAuthed(true)
  }

  async function refresh() {
    const result = await getAllRsvps(password)
    if (result.ok) {
      setRows(result.rows || [])
      setSummary(result.summary || null)
    }
  }

  function downloadCsv() {
    const header = ["Guest Name", "Status", "Attending Count", "Guests", "Dietary Notes", "Message", "Submitted At"]
    const escape = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`
    const lines = [header.map(escape).join(",")]
    for (const r of rows) {
      lines.push(
        [
          r.guestName,
          r.status,
          String(r.attendingCount ?? 0),
          r.guestNames ?? "",
          r.dietaryNotes ?? "",
          r.message ?? "",
          r.submittedAt ? new Date(r.submittedAt).toLocaleString() : "",
        ]
          .map(escape)
          .join(","),
      )
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "rsvp-responses.csv"
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!authed) {
    return (
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 sm:p-8 shadow-sm">
        <h1 className="font-serif text-2xl text-foreground font-bold text-center">Host Access</h1>
        <p className="mt-2 mb-6 text-center font-sans text-sm text-muted-foreground text-balance">
          Enter the host password to view RSVP responses.
        </p>
        <div className="space-y-3">
          <input
            type="password"
            value={password}
            placeholder="Password"
            aria-label="Host password"
            className="w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm font-sans text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            onChange={(e) => {
              setPassword(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter") unlock()
            }}
          />
          <button
            type="button"
            onClick={unlock}
            disabled={loading}
            className="w-full rounded-md bg-primary px-4 py-2.5 font-sans text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
          >
            {loading ? "Checking..." : "View Responses"}
          </button>
          {error && <p className="text-center font-sans text-xs text-destructive">{error}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="w-full max-w-4xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl text-foreground font-bold">RSVP Responses</h1>
          <p className="font-sans text-sm text-muted-foreground">All guest responses collected so far.</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={refresh}
            className="rounded-md border border-border bg-card px-3 py-2 font-sans text-xs font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={rows.length === 0}
            className="rounded-md bg-primary px-3 py-2 font-sans text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-40"
          >
            Export CSV
          </button>
        </div>
      </header>

      {summary && (
        <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Responses", value: summary.total },
            { label: "Attending", value: summary.attending },
            { label: "Not attending", value: summary.notAttending },
            { label: "Total headcount", value: summary.totalHeadcount },
          ].map((stat) => (
            <div key={stat.label} className="rounded-lg border border-border bg-card p-4">
              <dt className="font-sans text-[11px] uppercase tracking-wide text-muted-foreground">{stat.label}</dt>
              <dd className="mt-1 font-serif text-2xl font-bold text-foreground">{stat.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-10 text-center font-sans text-sm text-muted-foreground">
          No responses yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[720px] border-collapse bg-card text-left font-sans text-sm">
            <thead>
              <tr className="border-b border-border bg-secondary">
                {["Guest", "Status", "Party", "Guests with them", "Dietary", "Message", "Submitted"].map((h) => (
                  <th
                    key={h}
                    className="px-3 py-2.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 align-top">
                  <td className="px-3 py-3 font-medium text-foreground">{r.guestName}</td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
                        r.status === "Attending"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-foreground">{r.attendingCount ?? 0}</td>
                  <td className="px-3 py-3 text-muted-foreground text-pretty">{r.guestNames || "—"}</td>
                  <td className="px-3 py-3 text-muted-foreground text-pretty">{r.dietaryNotes || "—"}</td>
                  <td className="px-3 py-3 text-muted-foreground text-pretty">{r.message || "—"}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">
                    {r.submittedAt ? new Date(r.submittedAt).toLocaleString() : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
