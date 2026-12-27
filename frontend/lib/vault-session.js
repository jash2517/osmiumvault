const storageKey = "osmiumvault.session";
const configuredApiBase = process.env.NEXT_PUBLIC_VAULT_API_URL?.trim();
const apiBase = configuredApiBase
  ? configuredApiBase.replace(/\/+$/, "")
  : process.env.NODE_ENV === "production"
    ? ""
    : "http://127.0.0.1:3001";
let refreshInProgress;

export class VaultError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

export function rememberSession(session) {
  const { access_token, refresh_token } = session ?? {};
  if (!access_token || !refresh_token) {
    throw new VaultError("The server did not return a complete session.", 502);
  }
  const credentials = { access_token, refresh_token };
  sessionStorage.setItem(storageKey, JSON.stringify(credentials));
  return credentials;
}

export function clearSession() {
  sessionStorage.removeItem(storageKey);
}

export async function vaultRequest(
  path,
  { body, token, download, method = "GET" } = {},
) {
  if (!apiBase) {
    throw new VaultError(
      "This site is missing its vault API URL. Set NEXT_PUBLIC_VAULT_API_URL in the frontend service and rebuild the site.",
      0,
    );
  }

  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${apiBase}/v1${path}`, {
      method,
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(path.startsWith("/import/") ? 120000 : 15000),
    });
  } catch {
    throw new VaultError(
      "The vault server is unreachable. Check the connection and try again.",
      0,
    );
  }
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    const message =
      typeof details?.error === "string"
        ? details.error
        : "The vault could not complete the request.";
    throw new VaultError(
      response.status === 429
        ? "Too many requests. Wait a minute and try again."
        : message,
      response.status,
    );
  }
  if (download) return response.blob();
  return response.status === 204 ? null : response.json();
}

export async function privateRequest(path, options = {}) {
  const send = (token) => vaultRequest(path, { ...options, token });
  const original = readSession();
  if (!original) throw new VaultError("Sign in to open your vault.", 401);
  try {
    return await send(original.access_token);
  } catch (error) {
    if (error.status !== 401) throw error;
  }

  const current = readSession();
  if (!current) throw new VaultError("Sign in to open your vault.", 401);
  if (current.access_token !== original.access_token) {
    return send(current.access_token);
  }
  if (!refreshInProgress) {
    refreshInProgress = vaultRequest("/auth/refresh", {
      method: "POST",
      body: { refreshToken: current.refresh_token },
    })
      .then(({ session }) => {
        if (readSession()?.refresh_token !== current.refresh_token) {
          throw new VaultError(
            "The session has changed. Please sign in again.",
            401,
          );
        }
        return rememberSession(session);
      })
      .finally(() => {
        refreshInProgress = undefined;
      });
  }
  const refreshed = await refreshInProgress;
  return send(refreshed.access_token);
}
