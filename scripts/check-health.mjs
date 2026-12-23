const base = process.env.LIVE_BASE_URL;
const token = process.env.METRICS_TOKEN;
if (!base || !token) {
  console.error("Configure LIVE_BASE_URL and METRICS_TOKEN.");
  process.exit(2);
}
try {
  const url = new URL(base);
  const local = url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password) throw new Error("Invalid backend URL");
  const get = path => fetch(new URL(path,url),{
    redirect:"error", signal:AbortSignal.timeout(10000),
    headers:path === "/metrics" ? { Authorization:"Bearer " + token } : {}
  });
  const [ready,metrics] = await Promise.all([get("/ready"),get("/metrics")]);
  if (!ready.ok || !metrics.ok) throw new Error("Backend readiness or metrics request failed");
  const snapshot = await metrics.json();
  console.log(JSON.stringify(snapshot));
  if (snapshot.status !== "ok") process.exitCode = 1;
} catch {
  console.error("OsmiumVault monitoring check failed.");
  process.exitCode = 1;
}
