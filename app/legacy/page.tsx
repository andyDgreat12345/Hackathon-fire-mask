import { env } from "cloudflare:workers";
import { requireChatGPTUser, chatGPTSignOutPath } from "../chatgpt-auth";
import type { DashboardData } from "../../lib/dashboard-data";
import { loadActiveDashboardData } from "../../lib/supabase-dashboard";
import { Dashboard } from "../dashboard";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireChatGPTUser("/");
  let data: DashboardData | null = null;
  let dbError = false;
  try {
    data = await loadActiveDashboardData(env, Date.now());
  } catch {
    dbError = true;
  }

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            Firemask · private building pilot
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Building Pilot
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Owner-private. Signed in as {user.displayName}.
          </p>
        </div>
        <a
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700"
          href={chatGPTSignOutPath("/")}
          target="_top"
        >
          Sign out
        </a>
      </header>

      <section className="mt-5 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950">
        <p className="font-semibold">Readings are UNVERIFIED</p>
        <p className="mt-1">
          Raw ENS160 TVOC integers and device-reported sensor states are
          unverified. Authenticated delivery and sensor status do not establish
          sensor accuracy. This dashboard never shows a green safe state and
          never makes a fire or safety prediction.
        </p>
      </section>

      <Dashboard initialData={data} initialError={dbError} />
    </main>
  );
}
