import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import AccountLayout from "../../components/AccountLayout";
import { GrantFields, collectionGrants } from "../../components/VaultTools";
import {
  clearSession,
  privateRequest,
  readSession,
} from "../../lib/vault-session";
import { connectorRedirect, isAuthorizationId } from "../../lib/oauth-consent";

export default function ConsentPage() {
  const router = useRouter();
  const authorizationId = router.query.authorization_id;
  const [request, setRequest] = useState(null);
  const [scopes, setScopes] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const valid = isAuthorizationId(authorizationId);
  const path = valid ? `/oauth/authorizations/${authorizationId}` : "";

  useEffect(() => {
    if (!router.isReady || !valid) return;
    let active = true;
    setRequest(null);
    setScopes({});
    setError("");
    const signIn = () =>
      router.replace({
        pathname: "/login",
        query: { authorization_id: authorizationId },
      });
    if (!readSession()) {
      void signIn();
      return;
    }
    async function load() {
      try {
        const details = await privateRequest(path);
        if (!active) return;
        if (details.redirect_url) {
          const redirect = connectorRedirect(details.redirect_url);
          if (!redirect)
            throw new Error("The connector returned an invalid destination.");
          setRequest({ path, redirect });
          return;
        }
        const [collections, account] = await Promise.all([
          privateRequest("/collections"),
          privateRequest("/me"),
        ]);
        if (active) setRequest({ path, details, collections, account });
      } catch (failure) {
        if (!active) return;
        if (failure.status === 401) {
          clearSession();
          void signIn();
        } else {
          setError(
            failure.status === 404
              ? "This server has not enabled connector OAuth or the request is unavailable."
              : failure.message,
          );
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [authorizationId, path, retry, router, valid]);

  const current = request?.path === path ? request : null;
  const grants = collectionGrants(current?.collections ?? [], scopes);
  const destination = connectorRedirect(current?.details?.redirect_uri);

  async function submit(decision) {
    if (
      !current?.details ||
      busy ||
      (decision === "approve" && grants.length === 0)
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await privateRequest(path, {
        method: "POST",
        body: decision === "approve" ? { decision, grants } : { decision },
      });
      const redirect = connectorRedirect(result.redirect_url);
      if (!redirect)
        throw new Error("The connector returned an invalid destination.");
      window.location.assign(redirect);
    } catch (failure) {
      if (failure.status === 401) {
        clearSession();
        void router.replace({
          pathname: "/login",
          query: { authorization_id: authorizationId },
        });
      } else {
        setError(failure.message);
      }
      setBusy(false);
    }
  }

  return (
    <AccountLayout title="Authorize connector">
      <section
        className="vault-feed vault-panel consent-panel"
        aria-busy={busy}
      >
        <h1>Authorize connector</h1>
        {router.isReady && !valid && (
          <p className="account-error" role="alert">
            Open this page from a connector’s authorization request.
          </p>
        )}
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        {router.isReady && valid && !current && !error && (
          <p role="status">Loading authorization request…</p>
        )}
        {!current && error && (
          <button onClick={() => setRetry((count) => count + 1)}>Retry</button>
        )}
        {current?.redirect && (
          <>
            <p className="account-note">
              The provider has already resolved this request. Continue to{" "}
              {new URL(current.redirect).host}.
            </p>
            <a className="consent-continue" href={current.redirect}>
              Return to connector
            </a>
          </>
        )}
        {current?.details && (
          <>
            <h2>{current.details.client.name?.trim() || "OAuth connector"}</h2>
            <p className="account-note">
              Signed in as {current.account.email || "your OsmiumVault account"}
            </p>
            {destination && (
              <p className="account-note">
                Return destination: {new URL(destination).host}
              </p>
            )}
            {current.details.scope && (
              <p className="account-note">
                Requested OAuth scopes: <code>{current.details.scope}</code>
              </p>
            )}
            <p>
              Choose the collections this connector can access. Read and write
              also permits editing and deleting memories.
            </p>
            <fieldset disabled={busy} className="consent-grants">
              <legend>Collection access</legend>
              <GrantFields
                collections={current.collections}
                scopes={scopes}
                onChange={(id, access) =>
                  setScopes((previous) => ({ ...previous, [id]: access }))
                }
              />
              <div className="vault-actions">
                <button onClick={() => submit("deny")}>Deny</button>
                <button
                  className="primary"
                  disabled={grants.length === 0}
                  onClick={() => submit("approve")}
                >
                  Approve access
                </button>
              </div>
            </fieldset>
            {grants.length === 0 && (
              <p className="account-note">
                Select at least one collection to approve access.
              </p>
            )}
          </>
        )}
      </section>
    </AccountLayout>
  );
}
