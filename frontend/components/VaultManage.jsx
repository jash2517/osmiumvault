import { useRef, useState } from "react";
import { privateRequest } from "../lib/vault-session";
import { Resource } from "./VaultWorkspace";
import McpSetup from "./McpSetup";

export function Organizer({
  section,
  collections,
  projects,
  busy,
  runMutation,
  refresh,
  browse,
}) {
  const [editing, setEditing] = useState(null);
  const isProject = section === "Projects";
  const items = isProject ? projects : collections;
  const noun = isProject ? "project" : "collection";
  const path = "/" + section.toLowerCase();

  function save(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    runMutation(async () => {
      await privateRequest(editing.id ? path + "/" + editing.id : path, {
        method: editing.id ? "PUT" : "POST",
        body,
      });
      refresh(editing.id ? "Changes saved." : "Created " + noun + ".");
    });
  }
  function remove(item) {
    if (
      !window.confirm(
        "Delete " +
          noun +
          " “" +
          item.name +
          "”? " +
          (isProject
            ? "Linked memories must be moved first."
            : "Any grants and review drafts in this collection will be removed."),
      )
    )
      return;
    runMutation(async () => {
      await privateRequest(path + "/" + item.id, { method: "DELETE" });
      refresh("Removed " + noun + ".");
    });
  }
  return (
    <section className="vault-panel">
      <div className="vault-section-head">
        <div>
          <h2>{section}</h2>
          <p className="account-note">
            {isProject
              ? "Group work across collections. Access stays with each collection."
              : "Organize memories and set tool access in Connected tools."}
          </p>
        </div>
        <button
          className="primary"
          disabled={busy || !!editing}
          onClick={() => setEditing({})}
        >
          New {noun}
        </button>
      </div>
      {editing && (
        <form className="memory-editor" onSubmit={save}>
          <fieldset disabled={busy}>
            <label>
              Name
              <input
                name="name"
                required
                autoFocus
                maxLength={100}
                defaultValue={editing.name}
              />
            </label>
            <label>
              Description
              <textarea
                name="description"
                maxLength={1000}
                defaultValue={editing.description}
              />
            </label>
            <div className="vault-actions">
              <button type="submit" className="primary">
                Save {noun}
              </button>
              <button type="button" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <div className="vault-records">
        {!items.length && <p>No {section.toLowerCase()} yet.</p>}
        {items.map((item) => (
          <article key={item.id} className="vault-record">
            <div className="vault-record-head">
              <div>
                <h3>{item.name}</h3>
                {item.description && <p>{item.description}</p>}
              </div>
              <div className="vault-actions">
                <button
                  disabled={busy || !!editing}
                  onClick={() => browse({ [noun + "Id"]: item.id })}
                >
                  View memories
                </button>
                <button
                  disabled={busy || !!editing}
                  onClick={() => setEditing(item)}
                >
                  Edit {noun}
                </button>
                <button
                  className="vault-danger"
                  disabled={busy || !!editing}
                  onClick={() => remove(item)}
                >
                  Delete {noun}
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

export function SetupGuide({ collections, tools, go, savePreferences, busy }) {
  const ready = tools.some((tool) => !tool.revokedAt && tool.grants.length);
  return (
    <section className="vault-panel">
      <h2>Getting started</h2>
      <p className="account-note">
        Connect one assistant, then share the same collection with another.
      </p>
      <div className="vault-records">
        <article className="vault-record">
          <h3>01 · Choose a collection</h3>
          <p>
            {collections.length
              ? "You have " + collections.length + " collections."
              : "Create a collection for the context you want to share."}
          </p>
          <button onClick={() => go("Collections")}>Manage collections</button>
        </article>
        <article className="vault-record">
          <h3>02 · Grant access</h3>
          <p>
            {ready ? "A tool already has access. " : ""}Give each assistant a
            separate key. Choose read and write for the first tool and read only
            for the second.
          </p>
          <button onClick={() => go("Connected tools")}>Set up keys</button>
        </article>
        <article className="vault-record">
          <h3>03 · Copy the configuration</h3>
          <McpSetup />
        </article>
        <article className="vault-record">
          <h3>04 · Check your first handoff</h3>
          <p>
            Ask the first tool to save a short decision. Ask the second to
            recall it. Compare the memory IDs in the audit log.
          </p>
          <div className="vault-actions">
            <button onClick={() => go("Audit log")}>View activity</button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => savePreferences({ onboardingDone: true })}
            >
              Finish setup
            </button>
          </div>
        </article>
      </div>
    </section>
  );
}

export function Settings({
  user,
  preferences,
  collections,
  busy,
  onUnauthorized,
  go,
  runMutation,
  refresh,
  savePreferences,
}) {
  const [confirm, setConfirm] = useState("");
  function save(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    savePreferences({
      ...data,
      defaultCollection: data.defaultCollection || null,
      staleDays: Number(data.staleDays),
    });
  }
  function erase() {
    if (
      confirm !== "DELETE ALL MEMORIES" ||
      !window.confirm(
        "Permanently delete all memories and revision history for " +
          user.email +
          "? This cannot be undone.",
      )
    )
      return;
    runMutation(async () => {
      const result = await privateRequest("/privacy/delete-all", {
        method: "POST",
        body: { confirmation: confirm },
      });
      refresh("Deleted " + result.deleted + " memories.");
    });
  }
  return (
    <section className="vault-panel">
      <h2>Settings</h2>
      <p className="account-note">Signed in as {user.email}</p>
      <Resource path="/usage" onUnauthorized={onUnauthorized}>
        {(usage) => (
          <div className="vault-inset">
            <div className="vault-section-head">
              <h3>Daily requests</h3>
              <span className="vault-badge">{usage.plan} plan</span>
            </div>
            <progress
              aria-label="Daily request usage"
              max={usage.dailyLimit}
              value={usage.dailyRequests}
            />
            <p>
              {usage.dailyRequests} of {usage.dailyLimit} requests · Resets at{" "}
              {usage.resets}
            </p>
          </div>
        )}
      </Resource>
      <form className="memory-editor" onSubmit={save}>
        <h3>Preferences</h3>
        <fieldset disabled={busy}>
          <div className="vault-options">
            <label>
              Default collection
              <select
                name="defaultCollection"
                defaultValue={preferences.defaultCollection || ""}
              >
                <option value="">First available</option>
                {collections.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Default memory type
              <select name="defaultType" defaultValue={preferences.defaultType}>
                {[
                  "fact",
                  "preference",
                  "decision",
                  "snippet",
                  "project_context",
                ].map((t) => (
                  <option value={t} key={t}>
                    {t.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Feed spacing
              <select name="density" defaultValue={preferences.density}>
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </label>
            <label>
              Stale after (days)
              <input
                name="staleDays"
                type="number"
                required
                min="1"
                max="3650"
                defaultValue={preferences.staleDays}
              />
            </label>
          </div>
          <div className="vault-actions">
            <button className="primary">Save preferences</button>
          </div>
        </fieldset>
      </form>
      <div className="vault-actions">
        <button onClick={() => go("Connected tools")}>Manage API keys</button>
        <button onClick={() => go("Review inbox")}>OpenAI settings</button>
        <button onClick={() => go("Getting started")}>Setup guide</button>
      </div>
      <details className="vault-record danger-zone">
        <summary>Delete all memories</summary>
        <p>
          This permanently clears active and archived memories, versions, review
          drafts, jobs and reports. Your account, collections, projects, tools
          and audit history remain.
        </p>
        <button onClick={() => go("Export")}>Export a backup</button>
        <label>
          Type DELETE ALL MEMORIES
          <input
            autoComplete="off"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </label>
        <button
          className="vault-danger"
          disabled={busy || confirm !== "DELETE ALL MEMORIES"}
          onClick={erase}
        >
          Permanently delete memories
        </button>
      </details>
    </section>
  );
}

export function ImportPanel({
  collections,
  preferences,
  runMutation,
  busy,
  refresh,
  go,
  onUnauthorized,
}) {
  const [vendor, setVendor] = useState("json");
  const requestId = useRef(null);
  const native = vendor === "json";
  function upload(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    const collectionId = data.get("destination");
    runMutation(async () => {
      if (!file.size || file.size > 16 * 1024 * 1024)
        throw new Error("Choose a non-empty file up to 16 MiB.");
      const extension = file.name.split(".").pop().toLowerCase();
      const path = "/import/" + vendor;
      requestId.current ??= crypto.randomUUID();
      const params = { collectionId, requestId: requestId.current };
      let result;
      if (extension === "json") {
        let json;
        try {
          json = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
        } catch {
          throw new Error("This file contains invalid JSON.");
        }
        result = await privateRequest(path, {
          method: "POST",
          body: native ? json : { ...params, exportData: json },
        });
      } else if (
        !native &&
        (extension === "zip" || (vendor === "gemini" && extension === "html"))
      ) {
        result = await privateRequest(
          path + "?" + new URLSearchParams(params),
          {
            method: "POST",
            body: file,
            contentType: extension === "zip" ? "application/zip" : "text/html",
          },
        );
      } else throw new Error("Unsupported file for this source.");
      refresh(
        native
          ? "Imported " +
              result.imported +
              " memories. Skipped " +
              result.skipped +
              " existing records."
          : result.jobs.length +
              " extraction jobs queued for Review inbox. Text attachments included: " +
              (result.attachmentsIncluded?.length || 0) +
              ". Skipped: " +
              (result.attachmentsSkipped?.length || 0) +
              ".",
      );
    });
  }
  return (
    <section className="vault-panel">
      <h2>Import</h2>
      <form
        className="memory-editor"
        onSubmit={upload}
        onChange={() => {
          requestId.current = null;
        }}
      >
        <fieldset disabled={busy}>
          <label>
            Import source
            <select value={vendor} onChange={(e) => setVendor(e.target.value)}>
              <option value="json">OsmiumVault JSON</option>
              <option value="chatgpt">ChatGPT</option>
              <option value="claude">Claude</option>
              <option value="gemini">Gemini</option>
            </select>
          </label>
          <p className="account-note">
            {native
              ? "Restore current records directly. Matching collections are reused and revision history is not imported. If OpenAI is enabled, restored memories may be embedded."
              : "Selected conversations and supported text attachments go to OpenAI using your own key. Review drafts before saving. Images and PDFs are skipped."}
          </p>
          {!native && (
            <label>
              Destination
              <select
                required
                name="destination"
                defaultValue={preferences.defaultCollection || ""}
              >
                <option value="">Choose a collection</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Export file · 16 MiB maximum
            <input
              key={vendor}
              name="file"
              type="file"
              required
              accept={
                native
                  ? ".json"
                  : vendor === "gemini"
                    ? ".json,.zip,.html"
                    : ".json,.zip"
              }
            />
          </label>
          {native ? (
            <button className="primary">Restore JSON</button>
          ) : (
            <Resource path="/capture/jobs" onUnauthorized={onUnauthorized}>
              {(status) =>
                status.extractionEnabled ? (
                  <button className="primary" disabled={!collections.length}>
                    Send for review
                  </button>
                ) : (
                  <p>Enable OpenAI in Review inbox to import conversations.</p>
                )
              }
            </Resource>
          )}
        </fieldset>
      </form>
      <button disabled={busy} onClick={() => go("Review inbox")}>
        Open review inbox
      </button>
    </section>
  );
}
