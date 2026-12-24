import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useState } from "react";
import AccountLayout from "./AccountLayout";
import GoogleSignIn from "./GoogleSignIn";
import { rememberSession, vaultRequest } from "../lib/vault-session";
import { consentPath, isAuthorizationId } from "../lib/oauth-consent";

export default function AuthForm({ signup = false }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const title = signup ? "Create your vault" : "Sign in to your vault";
  const authorizationId = router.query.authorization_id;
  const connectorSignIn = isAuthorizationId(authorizationId);
  const alternate = signup ? "/login" : "/signup";
  const alternateHref = connectorSignIn
    ? { pathname: alternate, query: { authorization_id: authorizationId } }
    : alternate;

  useEffect(() => {
    // Email confirmation can return with a Supabase session in the URL fragment.
    // Confirm the email with Supabase, then start a fresh session via the form.
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (fragment.get("type") === "signup" || fragment.has("error_code")) {
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search,
      );
      if (fragment.has("error_code")) {
        setError(
          "This confirmation link could not be used. Request a new signup email or try signing in.",
        );
      } else {
        setNotice("You can now sign in with your email and password.");
      }
    }
  }, []);

  const signIn = useCallback(
    async (path, body) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const result = await vaultRequest(path, { method: "POST", body });
        if (result.confirmationRequired) {
          setNotice(
            "Check your email for a confirmation link, then come back to sign in.",
          );
          return true;
        }
        rememberSession(result.session);
        await router.replace(
          connectorSignIn ? consentPath(authorizationId) : "/vault",
        );
        return true;
      } catch (failure) {
        setError(failure.message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [router, connectorSignIn, authorizationId],
  );

  const googleSignIn = useCallback(
    (token, nonce) => signIn("/auth/google", { token, nonce }),
    [signIn],
  );

  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const credentials = {
      email: String(fields.get("email")).trim(),
      password: String(fields.get("password")),
    };
    void signIn(signup ? "/auth/register" : "/auth/login", credentials);
  }

  return (
    <AccountLayout title={title} variant="auth">
      <div className="auth-layout">
        <aside className="auth-story" aria-label="About OsmiumVault">
          <div className="auth-story-copy">
            <h2>Pick up where you left off.</h2>
            <p>
              Save a project decision in one AI assistant and find it in the
              next. Your memories live in one private vault.
            </p>
          </div>
          <figure className="auth-example">
            <figcaption>Example memory</figcaption>
            <blockquote>Use PostgreSQL for the project database.</blockquote>
            <div>
              <span>Saved in Codex</span>
              <span aria-hidden="true">→</span>
              <span>Recalled in Antigravity</span>
            </div>
          </figure>
        </aside>
        <section className="account-panel auth-panel">
          <h1>{title}</h1>
          {!connectorSignIn && (
            <p className="auth-description">
              {signup
                ? "Create a private space for the context you share with AI."
                : "Use your account to open your saved memories."}
            </p>
          )}
          {connectorSignIn && (
            <p className="account-note">
              Sign in to review the connector’s collection access.
            </p>
          )}
          <form onSubmit={submit}>
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
            {signup && (
              <p className="account-note">Use at least eight characters.</p>
            )}
            <button className="primary" disabled={busy}>
              {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
            </button>
          </form>
          {error && (
            <p className="account-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="account-note" role="status">
              {notice}
            </p>
          )}
          <div className="auth-divider">
            <span>or</span>
          </div>
          <GoogleSignIn onCredential={googleSignIn} busy={busy} />
          <p className="account-note">
            {signup ? "Already have an account? " : "New to OsmiumVault? "}
            <Link href={alternateHref}>
              {signup ? "Sign in" : "Create an account"}
            </Link>
          </p>
        </section>
      </div>
    </AccountLayout>
  );
}
