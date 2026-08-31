import { AdminResponses } from "@/components/admin-responses"

export const metadata = {
  title: "RSVP Responses — Host",
  robots: { index: false, follow: false },
}

export default function AdminPage() {
  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4 sm:p-8">
      <AdminResponses />
    </main>
  )
}
