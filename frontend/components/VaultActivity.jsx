import { useEffect, useState } from "react";
import { privateRequest } from "../lib/vault-session";

const pageSize = 25;
const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});
const actionLabels = {
  create_tool_key: "Created API key",
  rotate_tool_key: "Rotated API key",
  update_tool_grants: "Updated tool permissions",
  revoke_tool_key: "Revoked tool access",
};

function describeAction(action) {
  if (actionLabels[action]) return actionLabels[action];
  const label = action.replaceAll("_", " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export default function VaultActivity({ onUnauthorized }) {
  const [view, setView] = useState(null);
  const [mode, setMode] = useState("important");
  const [cursor, setCursor] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ limit: pageSize + 1, view: mode });
    if (cursor) params.set("before", cursor);
    privateRequest(`/audit?${params}`)
      .then((events) => {
        if (active)
          setView({
            events: events.slice(0, pageSize),
            hasOlder: events.length > pageSize,
          });
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) onUnauthorized();
        else setView({ error: error.message });
      });
    return () => {
      active = false;
    };
  }, [cursor, mode, onUnauthorized, revision]);

  function navigate(next) {
    setView(null);
    setCursor(next);
    setRevision((value) => value + 1);
  }

  return (
    <section className="vault-panel" aria-labelledby="vault-activity-title">
      <div className="vault-section-head">
        <div>
          <h2 id="vault-activity-title">Audit log</h2>
          <p className="account-note">
            Important activity includes vault changes, permission updates, and
            connected tool access.
          </p>
        </div>
        <div className="vault-actions">
          <label>
            Show
            <select
              aria-label="Audit activity view"
              value={mode}
              onChange={(event) => {
                setMode(event.target.value);
                navigate("");
              }}
            >
              <option value="important">Important activity</option>
              <option value="all">All activity</option>
            </select>
          </label>
          <button disabled={!view} onClick={() => navigate("")}>
            Refresh activity
          </button>
        </div>
      </div>
      {!view && <p role="status">Loading activity…</p>}
      {view?.error && (
        <p className="account-error" role="alert">
          {view.error}
        </p>
      )}
      {view?.events?.length === 0 && (
        <p className="vault-inset account-note">
          No activity matches this view.
        </p>
      )}
      <ol className="vault-records vault-events">
        {view?.events?.map((event) => (
          <li className="vault-record" key={event.id}>
            <div className="vault-record-head">
              <div>
                <h3>{describeAction(event.action)}</h3>
                <span className="account-note">
                  {event.toolName ??
                    (event.keyId ? "Tool key" : "Vault account")}
                </span>
              </div>
              <time dateTime={event.createdAt}>
                {dateFormat.format(new Date(event.createdAt))}
              </time>
            </div>
            {event.memoryIds.length > 0 && (
              <details>
                <summary>
                  {event.memoryIds.length}{" "}
                  {event.memoryIds.length === 1 ? "memory" : "memories"}
                </summary>
                <ul>
                  {event.memoryIds.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ol>
      {view?.hasOlder && (
        <button onClick={() => navigate(view.events.at(-1).id)}>
          Older events
        </button>
      )}
    </section>
  );
}
