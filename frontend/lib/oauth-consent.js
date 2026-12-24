export function isAuthorizationId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{16,128}$/.test(value);
}

export function consentPath(id) {
  return `/oauth/consent?authorization_id=${encodeURIComponent(id)}`;
}

export function connectorRedirect(value) {
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      !url.username &&
      !url.password &&
      (url.protocol === "https:" || (loopback && url.protocol === "http:"))
    ) {
      return url.href;
    }
  } catch {}
  return null;
}
