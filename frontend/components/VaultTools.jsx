import { useEffect, useState } from "react";
import { privateRequest } from "../lib/vault-session";
import McpSetup from "./McpSetup";

const levels = {
  none: "No access",
  read: "Read only",
  write: "Read and write",
};

export function GrantFields({ collections, scopes, onChange }) {
  if (!collections.length) {
    return (
      <p className="account-note">
        Create a collection from the Memories tab to grant access. A tool with
        no grants cannot access any collection.
      </p>
    );
  }
  return (
    <div className="grant-grid">
      {collections.map((collection) => (
        <label className="grant-row" key={collection.id}>
          <span>{collection.name}</span>
          <select
            aria-label={`Access for ${collection.name}`}
            value={scopes[collection.id] ?? "none"}
            onChange={(event) => onChange(collection.id, event.target.value)}
          >
            {Object.entries(levels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function collectionGrants(collections, scopes) {
  return collections.flatMap(({ id }) => {
    const access = scopes[id];
    return access === "read" || access === "write"
      ? [{ collectionId: id, access }]
      : [];
  });
}

export default function VaultTools({
  collections,
  onUnauthorized,
  locked,
  setLocked,
}) {
  const [connections, setConnections] = useState(null);
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [editing, setEditing] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);

  useEffect(() => {
    let active = true;
    privateRequest("/tool-keys")
      .then((items) => {
        if (active) setConnections(items.filter((item) => item.oauthClientId));
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) onUnauthorized();
        else setFeedback({ error: true, text: error.message });
      });
    return () => {
      active = false;
    };
  }, [onUnauthorized, revision]);

  async function change(connection, grants) {
    setLocked(true);
    setFeedback(null);
    try {
      const path = "/tool-keys/" + connection.id;
      await privateRequest(grants ? path + "/grants" : path, {
        method: grants ? "PUT" : "DELETE",
        body: grants,
      });
      setEditing(null);
      setDisconnecting(null);
      setFeedback({
        text: grants ? "Collection access updated." : "AI tool disconnected.",
      });
      setRevision((value) => value + 1);
    } catch (error) {
      if (error.status === 401) onUnauthorized();
      else setFeedback({ error: true, text: error.message });
    } finally {
      setLocked(false);
    }
  }

  const collectionNames = new Map(
    collections.map(({ id, name }) => [id, name]),
  );
  return (
    <section className="vault-panel" aria-labelledby="vault-tools-title">
      <h2 id="vault-tools-title">Connected tools</h2>
      <McpSetup />
      <div className="vault-section-head">
        <h3>OAuth connections</h3>
        <button
          disabled={locked}
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh connections
        </button>
      </div>
      {feedback && (
        <p
          role={feedback.error ? "alert" : "status"}
          className={feedback.error ? "account-error" : "account-note"}
        >
          {feedback.text}
        </p>
      )}
      {!connections && !feedback?.error && (
        <p role="status">Loading connected tools…</p>
      )}
      {connections?.length === 0 && (
        <p className="account-note">No OAuth connections yet.</p>
      )}
      <div className="vault-records">
        {connections?.map((connection) => (
          <article className="vault-record" key={connection.id}>
            <div className="vault-record-head">
              <h3>{connection.name}</h3>
              <span className="vault-badge">
                {connection.revokedAt ? "Disconnected" : "Active"}
              </span>
            </div>
            {!connection.revokedAt && (
              <>
                {connection.grants.length ? (
                  <ul
                    className="vault-grants"
                    aria-label="Collection permissions"
                  >
                    {connection.grants.map((grant) => (
                      <li key={grant.collectionId}>
                        <strong>
                          {collectionNames.get(grant.collectionId) ??
                            "Unavailable collection"}
                        </strong>{" "}
                        {levels[grant.access]}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="account-note">No collection access.</p>
                )}
                <div className="vault-actions">
                  <button
                    disabled={locked || Boolean(editing || disconnecting)}
                    onClick={() =>
                      setEditing({
                        id: connection.id,
                        scopes: Object.fromEntries(
                          connection.grants.map((grant) => [
                            grant.collectionId,
                            grant.access,
                          ]),
                        ),
                      })
                    }
                  >
                    Edit permissions
                  </button>
                  <button
                    disabled={locked || Boolean(editing || disconnecting)}
                    onClick={() => setDisconnecting(connection.id)}
                  >
                    Disconnect
                  </button>
                </div>
              </>
            )}
            {editing?.id === connection.id && (
              <form
                className="memory-editor"
                onSubmit={(event) => {
                  event.preventDefault();
                  void change(
                    connection,
                    collectionGrants(collections, editing.scopes),
                  );
                }}
              >
                <fieldset disabled={locked}>
                  <GrantFields
                    collections={collections}
                    scopes={editing.scopes}
                    onChange={(id, access) =>
                      setEditing((current) => ({
                        ...current,
                        scopes: { ...current.scopes, [id]: access },
                      }))
                    }
                  />
                  <div className="vault-actions">
                    <button type="submit" className="primary">
                      Save permissions
                    </button>
                    <button type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </fieldset>
              </form>
            )}
            {disconnecting === connection.id && (
              <div className="vault-inset">
                <p>Disconnect this app from My Vault?</p>
                <div className="vault-actions">
                  <button
                    className="vault-danger"
                    disabled={locked}
                    onClick={() => void change(connection)}
                  >
                    Confirm disconnection
                  </button>
                  <button
                    disabled={locked}
                    onClick={() => setDisconnecting(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
