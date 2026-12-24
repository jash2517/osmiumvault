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
  const [keys, setKeys] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [draft, setDraft] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [secret, setSecret] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    privateRequest("/tool-keys")
      .then((result) => {
        if (active) setKeys(result);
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

  function refresh() {
    setKeys(null);
    setRevision((value) => value + 1);
  }

  function beginDraft(key) {
    setFeedback(null);
    setDraft({
      key,
      scopes: Object.fromEntries(
        (key?.grants ?? []).map((grant) => [grant.collectionId, grant.access]),
      ),
    });
  }

  async function mutate(operation) {
    setLocked(true);
    setFeedback(null);
    try {
      await operation();
      refresh();
    } catch (error) {
      if (error.status === 401) onUnauthorized();
      else setFeedback({ error: true, text: error.message });
    } finally {
      setLocked(false);
    }
  }

  function save(event) {
    event.preventDefault();
    const editing = Boolean(draft.key);
    const name = String(
      new FormData(event.currentTarget).get("toolName") ?? "",
    ).trim();
    if (!editing && !name) {
      setFeedback({ error: true, text: "Enter a tool name." });
      return;
    }
    const grants = collectionGrants(collections, draft.scopes);
    void mutate(async () => {
      if (editing) {
        await privateRequest(`/tool-keys/${draft.key.id}/grants`, {
          method: "PUT",
          body: grants,
        });
      } else {
        const result = await privateRequest("/tool-keys", {
          method: "POST",
          body: { name, grants },
        });
        setSecret({ tool: result.name, token: result.token });
      }
      setDraft(null);
      setFeedback({
        text: editing ? "Collection permissions updated." : "API key created.",
      });
    });
  }

  function confirmAction() {
    const { key, action } = confirmation;
    void mutate(async () => {
      const path = `/tool-keys/${key.id}`;
      if (action === "rotate") {
        const result = await privateRequest(path + "/rotate", {
          method: "POST",
        });
        setSecret({ tool: result.name, token: result.token });
      } else {
        await privateRequest(path, { method: "DELETE" });
      }
      setConfirmation(null);
      setFeedback({
        text:
          action === "rotate"
            ? "Key rotated. The previous key is invalid."
            : "Tool access revoked.",
      });
    });
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(secret.token);
      setFeedback({ text: "API key copied." });
    } catch {
      setFeedback({
        error: true,
        text: "Clipboard unavailable. Select the key and copy it manually.",
      });
    }
  }

  const controlsDisabled = locked || Boolean(draft || confirmation || secret);
  const collectionNames = new Map(
    collections.map((collection) => [collection.id, collection.name]),
  );
  function renderRecords(records) {
    return (
      <div className="vault-records">
        {records.map((key) => (
          <article className="vault-record" key={key.id}>
            <div className="vault-record-head">
              <div>
                <h3>{key.name}</h3>
                <span className="account-note">
                  {key.oauthClientId ? "OAuth connection" : "API key"}
                </span>
              </div>
              <span className="vault-badge">
                {key.revokedAt ? "Revoked" : "Active"}
              </span>
            </div>
            {key.revokedAt ? (
              <p className="account-note">
                This tool can no longer access the vault.
              </p>
            ) : key.grants.length ? (
              <ul className="vault-grants" aria-label="Collection permissions">
                {key.grants.map((grant) => (
                  <li key={grant.collectionId}>
                    <strong>
                      {collectionNames.get(grant.collectionId) ??
                        "Unavailable collection"}
                    </strong>{" "}
                    <span>{levels[grant.access]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="account-note">No collection access</p>
            )}
            {!key.revokedAt && (
              <div className="vault-actions">
                <button
                  disabled={controlsDisabled}
                  onClick={() => beginDraft(key)}
                >
                  Edit permissions
                </button>
                {!key.oauthClientId && (
                  <button
                    disabled={controlsDisabled}
                    onClick={() => setConfirmation({ key, action: "rotate" })}
                  >
                    Rotate key
                  </button>
                )}
                <button
                  className="vault-danger"
                  disabled={controlsDisabled}
                  onClick={() => setConfirmation({ key, action: "revoke" })}
                >
                  Revoke access
                </button>
              </div>
            )}
            {confirmation?.key.id === key.id && (
              <div className="vault-inset">
                <h3>
                  {confirmation.action === "rotate"
                    ? "Replace this API key?"
                    : "Revoke this tool’s access?"}
                </h3>
                <p className="account-note">
                  The current credential will stop working immediately.
                </p>
                <div className="vault-actions">
                  <button
                    className="vault-danger"
                    disabled={locked}
                    onClick={confirmAction}
                  >
                    {confirmation.action === "rotate"
                      ? "Confirm rotation"
                      : "Confirm revocation"}
                  </button>
                  <button
                    disabled={locked}
                    onClick={() => setConfirmation(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </article>
        ))}
      </div>
    );
  }

  const oauthConnections = keys?.filter((key) => key.oauthClientId) ?? [];
  const manualKeys = keys?.filter((key) => !key.oauthClientId) ?? [];
  return (
    <section className="vault-panel" aria-labelledby="vault-tools-title">
      <h2 id="vault-tools-title">Connected tools</h2>
      <McpSetup />
      <h3>OAuth connections</h3>
      {keys && !oauthConnections.length && (
        <p className="account-note">No OAuth connections yet.</p>
      )}
      {renderRecords(oauthConnections)}
      <details className="vault-inset advanced-tool-setup">
        <summary>Advanced setup</summary>
        <p className="account-note">
          Create and manage scoped API keys for local agents and custom clients.
        </p>
        <button
          className="primary"
          disabled={controlsDisabled || !keys}
          onClick={() => beginDraft()}
        >
          Create API key
        </button>
        <McpSetup manual />
        {keys && !manualKeys.length && (
          <p className="account-note">No API keys yet.</p>
        )}
        {renderRecords(manualKeys)}
      </details>
      {feedback && (
        <p
          className={feedback.error ? "account-error" : "account-note"}
          role={feedback.error ? "alert" : "status"}
        >
          {feedback.text}
        </p>
      )}
      {secret && (
        <div className="vault-inset">
          <h3>API key for {secret.tool}</h3>
          <p className="account-note">
            Copy this key now. It is shown only once.
          </p>
          <input
            aria-label="One-time API key"
            className="vault-secret"
            value={secret.token}
            readOnly
            autoComplete="off"
            spellCheck={false}
            onFocus={(event) => event.target.select()}
          />
          <div className="vault-actions">
            <button className="primary" onClick={copyKey}>
              Copy key
            </button>
            <button
              onClick={() => {
                setSecret(null);
                setFeedback(null);
              }}
            >
              Dismiss key
            </button>
          </div>
        </div>
      )}
      {draft && (
        <form className="memory-editor" onSubmit={save}>
          <h3>
            {draft.key
              ? `Edit access for ${draft.key.name}`
              : "New scoped API key"}
          </h3>
          <fieldset disabled={locked}>
            {!draft.key && (
              <label>
                Tool name
                <input
                  name="toolName"
                  required
                  maxLength={100}
                  placeholder="e.g. Claude Code"
                />
              </label>
            )}
            <p className="account-note">
              Read and write includes permission to edit and delete memories in
              that collection.
            </p>
            <GrantFields
              collections={collections}
              scopes={draft.scopes}
              onChange={(id, access) =>
                setDraft((current) => ({
                  ...current,
                  scopes: { ...current.scopes, [id]: access },
                }))
              }
            />
            <div className="vault-actions">
              <button className="primary" type="submit">
                {draft.key ? "Save permissions" : "Generate key"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setFeedback(null);
                }}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {!keys && !feedback?.error && (
        <p role="status">Loading connected tools…</p>
      )}
      {!keys && feedback?.error && (
        <button
          onClick={() => {
            setFeedback(null);
            refresh();
          }}
        >
          Retry
        </button>
      )}
    </section>
  );
}
