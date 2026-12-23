import { useEffect, useRef, useState } from "react";
import { privateRequest } from "../lib/vault-session";

const maxChecks = 20;
const interval = 3000;

function jobLabel(job) {
  if (job.status === "failed") return "Extraction failed";
  if (job.status === "queued") return "Waiting or processing";
  if (job.draftCount === 0) return "Completed · No suggestions";
  return `Completed · ${job.draftCount} ${job.draftCount === 1 ? "suggestion" : "suggestions"}`;
}

export default function VaultInbox({
  collections,
  locked,
  setLocked,
  onUnauthorized,
}) {
  const [view, setView] = useState(null);
  const [chat, setChat] = useState("");
  const [collection, setCollection] = useState(collections[0]?.id ?? "");
  const [revision, setRevision] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [checking, setChecking] = useState(false);
  const submission = useRef(null);
  const checks = useRef(0);
  const collectionNames = new Map(
    collections.map((item) => [item.id, item.name]),
  );

  useEffect(() => {
    let active = true;
    let timer;
    async function load() {
      try {
        const [queue, drafts] = await Promise.all([
          privateRequest("/capture/jobs"),
          privateRequest("/capture/inbox"),
        ]);
        if (!active) return;
        setView({ ...queue, drafts });
        setLoadError("");
        if (
          queue.jobs.some((job) => job.status === "queued") &&
          checks.current < maxChecks
        ) {
          checks.current++;
          setChecking(true);
          timer = setTimeout(load, interval);
        } else {
          setChecking(false);
        }
      } catch (error) {
        if (!active) return;
        setChecking(false);
        if (error.status === 401) onUnauthorized();
        else setLoadError(error.message);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [revision, onUnauthorized]);

  function refresh() {
    checks.current = 0;
    setRevision((value) => value + 1);
  }

  async function mutate(operation) {
    setLocked(true);
    setFeedback(null);
    try {
      await operation();
      refresh();
    } catch (error) {
      if (error.status === 401) onUnauthorized();
      else setFeedback({ error: true, message: error.message });
      if (error.status === 404) refresh();
    } finally {
      setLocked(false);
    }
  }

  function configure(event) {
    event.preventDefault();
    const field = event.currentTarget.elements.providerKey;
    const key = field.value.trim();
    field.value = "";
    void mutate(async () => {
      await privateRequest("/settings/openai", {
        method: "PUT",
        body: { key },
      });
      setFeedback({ message: "Key saved. OpenAI will check it on first use." });
    });
  }

  function disconnect() {
    void mutate(async () => {
      await privateRequest("/settings/openai", { method: "DELETE" });
      setFeedback({
        message: "Key removed. Keyword search remains available.",
      });
    });
  }

  function backfill() {
    if (
      !window.confirm(
        "Send all memories missing embeddings to OpenAI? Your account will be billed for usage.",
      )
    )
      return;
    void mutate(async () => {
      const { queued } = await privateRequest("/embeddings/backfill", {
        method: "POST",
      });
      setFeedback({ message: "Memories queued for embedding: " + queued });
    });
  }

  function queue(event) {
    event.preventDefault();
    const transcript = chat.trim();
    if (!transcript || !collection || !view?.extractionEnabled || locked)
      return;
    if (
      submission.current?.chat !== transcript ||
      submission.current.collectionId !== collection
    ) {
      submission.current = {
        chat: transcript,
        collectionId: collection,
        requestId: crypto.randomUUID(),
      };
    }
    void mutate(async () => {
      await privateRequest("/capture/queue", {
        method: "POST",
        body: submission.current,
      });
      submission.current = null;
      setChat("");
      setFeedback({
        message:
          "Conversation queued. Suggestions will appear here when extraction finishes.",
      });
    });
  }

  function decide(id, decision) {
    if (locked) return;
    void mutate(async () => {
      await privateRequest(`/capture/inbox/${id}`, {
        method: "POST",
        body: { decision },
      });
      setView((previous) => ({
        ...previous,
        drafts: previous.drafts.filter((entry) => entry.id !== id),
      }));
      setFeedback({
        message:
          decision === "accept"
            ? "Memory approved and saved."
            : "Suggestion dismissed.",
      });
    });
  }

  return (
    <section className="vault-panel" aria-labelledby="vault-inbox-title">
      <div className="vault-section-head">
        <div>
          <h2 id="vault-inbox-title">Review inbox</h2>
          <p className="account-note">
            Review suggested memories before they enter your vault.
          </p>
        </div>
        <button disabled={locked} onClick={refresh}>
          Refresh inbox
        </button>
      </div>
      {feedback && (
        <p
          role={feedback.error ? "alert" : "status"}
          className={feedback.error ? "account-error" : "account-note"}
        >
          {feedback.message}
        </p>
      )}
      {loadError && (
        <p role="alert" className="account-error">
          {loadError}
        </p>
      )}
      {!view && !loadError && <p role="status">Loading review inbox…</p>}
      {view && (
        <>
          {view.ai && (
            <form className="memory-editor" onSubmit={configure}>
              <h3>
                OpenAI ·{" "}
                {view.extractionEnabled
                  ? "Enabled"
                  : view.ai.connected
                    ? "Paused"
                    : "Off"}
              </h3>
              <p className="account-note">
                Optional. Enabling sends submitted conversations, new or edited
                memories and searches (including connected tools) to OpenAI on
                your own API billing account. Your key is encrypted on the
                server. Keyword search and MCP work without it.
              </p>
              {view.ai.status === "credits" && (
                <p role="alert" className="account-error">
                  OpenAI credits exhausted. Add credits and re-enter your key,
                  or use another key. Retry failed extractions and backfill
                  missing embeddings after reconnecting.
                </p>
              )}
              {view.ai.status === "invalid" && (
                <p role="alert" className="account-error">
                  OpenAI denied access. Check your key and model permissions,
                  then reconnect.
                </p>
              )}
              {!view.ai.available && (
                <p className="account-note">
                  Key storage is unavailable on this server.
                </p>
              )}
              <fieldset disabled={locked}>
                {view.ai.available && (
                  <>
                    <label>
                      OpenAI API key
                      <input
                        type="password"
                        name="providerKey"
                        required
                        autoComplete="new-password"
                        placeholder="sk-…"
                        maxLength={503}
                      />
                    </label>
                    <button type="submit">
                      {view.ai.connected
                        ? "Replace key and enable"
                        : "Enable OpenAI"}
                    </button>
                  </>
                )}
                {view.extractionEnabled && (
                  <button type="button" onClick={backfill}>
                    Embed existing memories
                  </button>
                )}
                {view.ai.connected && (
                  <button type="button" onClick={disconnect}>
                    Remove key
                  </button>
                )}
              </fieldset>
            </form>
          )}
          <form className="memory-editor" onSubmit={queue}>
            <h3>Extract from a conversation</h3>
            <p className="account-note">
              The transcript is sent to your configured AI provider. Remove
              credentials and private information before submitting.
            </p>
            {!view.extractionEnabled && (
              <p className="account-note">
                AI extraction is off. Existing drafts can still be reviewed.
              </p>
            )}
            {collections.length === 0 && (
              <p className="account-note">
                Create a collection in Memories to choose where approved
                suggestions will be saved.
              </p>
            )}
            <fieldset
              disabled={
                locked || !view.extractionEnabled || collections.length === 0
              }
            >
              <label>
                Conversation
                <textarea
                  rows={7}
                  value={chat}
                  onChange={(event) => setChat(event.target.value)}
                  required
                  maxLength={24000}
                  placeholder="Paste a conversation with decisions, facts, or preferences…"
                />
              </label>
              <label>
                Destination collection
                <select
                  aria-label="Destination collection"
                  value={collection}
                  onChange={(event) => setCollection(event.target.value)}
                  required
                >
                  <option value="">Choose a collection</option>
                  {collections.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="vault-actions">
                <button
                  className="primary"
                  type="submit"
                  disabled={!chat.trim() || !collection}
                >
                  Extract suggestions
                </button>
              </div>
            </fieldset>
          </form>
          {view.jobs.length > 0 && (
            <details className="vault-record">
              <summary>
                Recent extraction jobs
                {checking ? " · Checking for updates" : ""}
              </summary>
              <ul className="capture-job-list">
                {view.jobs.map((job) => (
                  <li key={job.id}>
                    <span>{jobLabel(job)}</span>
                    <code>{job.id.slice(0, 8)}</code>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="vault-section-head capture-review-head">
            <h3>Pending suggestions</h3>
            <span className="vault-badge">{view.drafts.length} to review</span>
          </div>
          {view.drafts.length === 0 && (
            <p className="vault-inset account-note">No pending suggestions.</p>
          )}
          <div className="vault-records">
            {view.drafts.map((entry) => (
              <article className="vault-record capture-draft" key={entry.id}>
                <div className="vault-record-head">
                  <h3>{entry.draft.title}</h3>
                  <span className="vault-badge">
                    {collectionNames.get(entry.collectionId) ??
                      "Collection unavailable"}
                  </span>
                </div>
                <p>{entry.draft.content}</p>
                {entry.draft.tags?.length > 0 && (
                  <ul className="vault-grants" aria-label="Suggested tags">
                    {entry.draft.tags.map((tag, index) => (
                      <li key={index}>{tag}</li>
                    ))}
                  </ul>
                )}
                <div className="vault-actions">
                  <button
                    className="primary"
                    disabled={locked}
                    onClick={() => decide(entry.id, "accept")}
                  >
                    Approve memory
                  </button>
                  <button
                    disabled={locked}
                    onClick={() => decide(entry.id, "dismiss")}
                  >
                    Dismiss suggestion
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
