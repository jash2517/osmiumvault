export function isAuthorizationId(value) {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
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
