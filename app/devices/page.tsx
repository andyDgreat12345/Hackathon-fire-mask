import { env } from "cloudflare:workers";
import { requireChatGPTUser, chatGPTSignOutPath } from "../chatgpt-auth";
import { FactoryDashboard, type FactorySnapshot } from "../factory-dashboard";
import { factoryCanWrite, factoryRequest } from "../../lib/factory-cloud";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await requireChatGPTUser("/devices");
  let data: FactorySnapshot | null = null;
  let failed = false;
  try {
    const snapshot = await factoryRequest(env, "/snapshot") as FactorySnapshot;
    if (snapshot.schema_version !== "firemask-v2" || !Array.isArray(snapshot.devices)) throw new Error("invalid_snapshot");
    data = snapshot;
  } catch {
    failed = true;
  }

  return <FactoryDashboard initialData={data} initialError={failed}
    canWrite={factoryCanWrite(user, env)} displayName={user.displayName}
    signOutPath={chatGPTSignOutPath("/")} />;
}
