export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-black px-6 text-center">
      <span className="badge-silver">SUPAGENT</span>
      <h1 className="text-4xl font-extrabold text-white">Supabase Account Copilot &amp; Schema/Security Architect</h1>
      <p className="max-w-xl text-[#94A3B8]">
        Scaffold initialized. The full 3D cinematic landing page, intake wizard, scanner, and execution engine ship on the feature branch.
      </p>
      <a href="/dashboard" className="btn-primary">Open control plane</a>
    </main>
  );
}
