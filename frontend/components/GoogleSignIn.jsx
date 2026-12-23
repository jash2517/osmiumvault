import Script from "next/script";
import { useEffect, useRef, useState } from "react";

const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

export default function GoogleSignIn({ onCredential, busy }) {
  const target = useRef(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready || !target.current) return;
    const container = target.current;
    let active = true;

    async function renderButton() {
      const random = crypto.getRandomValues(new Uint8Array(32));
      const nonce = btoa(String.fromCharCode(...random));
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(nonce),
      );
      const hashedNonce = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      if (!active) return;

      const identity = window.google.accounts.id;
      identity.initialize({
        client_id: clientId,
        nonce: hashedNonce,
        callback: async ({ credential }) => {
          if (!active || !credential) return;
          const succeeded = await onCredential(credential, nonce);
          if (active && !succeeded) setAttempt((previous) => previous + 1);
        },
      });
      identity.renderButton(container, {
        theme: "filled_black",
        size: "large",
        text: "continue_with",
      });
    }

    renderButton().catch(() => {
      if (active)
        setError("Google sign-in could not start. Reload and try again.");
    });
    return () => {
      active = false;
      container.replaceChildren();
    };
  }, [ready, attempt, onCredential]);

  if (!clientId)
    return (
      <p className="account-note">
        Google sign-in is unavailable on this instance.
      </p>
    );
  return (
    <div className="google-auth">
      <Script
        src="https://accounts.google.com/gsi/client"
        onReady={() => setReady(true)}
        onError={() =>
          setError(
            "Google sign-in could not load. Check your connection and reload.",
          )
        }
      />
      {error && <p role="alert">{error}</p>}
      {!ready && !error && <p role="status">Loading Google sign-in…</p>}
      <div ref={target} inert={busy} />
    </div>
  );
}
