import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SUPAgent — Supabase Account Copilot & Schema/Security Architect",
  description:
    "26-question architecture intake, deterministic AST + SQL security scanning, and environment-isolated Supabase Management API execution with rollback pairs. Branch/Staging first, Production gated."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-black text-[#E2E8F0]">{children}</body>
    </html>
  );
}
