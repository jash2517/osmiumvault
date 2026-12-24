import {
  Organizer,
  SetupGuide,
  ImportPanel,
  Settings,
} from "../../components/VaultManage";
import { Health, Digest, Related } from "../../components/VaultHealth";
import {
  Resource,
  Graph,
  Timeline,
  History,
  ExportPanel,
} from "../../components/VaultWorkspace";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import AccountLayout from "../../components/AccountLayout";
import MemoryEditor from "../../components/MemoryEditor";
import VaultActivity from "../../components/VaultActivity";
import VaultInbox from "../../components/VaultInbox";
import VaultTools from "../../components/VaultTools";
import {
  clearSession,
  privateRequest,
  readSession,
} from "../../lib/vault-session";

const pageSize = 24;
const navigation = [
  [
    "Library",
    [
      "Memories",
      "Advanced search",
      "Graph",
      "Timeline",
      "Collections",
      "Projects",
    ],
  ],
  ["Review", ["Review inbox", "Memory health", "Weekly digest"]],
  ["Access", ["Connected tools", "Audit log", "Getting started"]],
  ["Account", ["Import", "Export", "Settings"]],
];

function dateField(value) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

export default function VaultPage() {
  const router = useRouter();
  const [view, setView] = useState({ loading: true });
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [projects, setProjects] = useState([]);
  const [collections, setCollections] = useState([]);
  const [filters, setFilters] = useState({});
  const [section, setSection] = useState("Memories");
  const onUnauthorized = useCallback(() => {
    clearSession();
    setView({ loading: true });
    void router.replace("/login");
  }, [router]);

  useEffect(() => {
    let active = true;
    if (!readSession()) {
      void router.replace("/login");
      return;
    }
    async function load() {
      setView({ loading: true });
      try {
        const user = await privateRequest("/me");
        if (!active) return;
        const params = new URLSearchParams({
          ...filters,
          limit: pageSize + 1,
          offset: page * pageSize,
          query,
        });
        const [memories, availableCollections, availableProjects] =
          await Promise.all([
            privateRequest(`/memories?${params}`),
            privateRequest("/collections"),
            privateRequest("/projects"),
          ]);
        if (active && page > 0 && memories.length === 0) {
          setPage(page - 1);
          return;
        }
        if (active) {
          setProjects(availableProjects);
          setCollections(availableCollections);
          setView({
            user,
            memories: memories.slice(0, pageSize),
            hasNext: memories.length > pageSize,
          });
        }
      } catch (error) {
        if (!active) return;
        if (error.status === 401) {
          clearSession();
          await router.replace("/login");
        } else {
          setView({ error: error.message });
        }
      }
    }
    void load();
    function restore(event) {
      if (event.persisted && !readSession()) void router.replace("/login");
    }
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      window.removeEventListener("pageshow", restore);
    };
  }, [page, query, retry, router, filters]);

  function applySearch(event) {
    event.preventDefault();
    setEditor(null);
    setPendingDelete(null);
    setFeedback(null);
    setPage(0);
    const data = new FormData(event.currentTarget);
    const next = Object.fromEntries(
      [...data].filter(([, value]) => value.trim()),
    );
    if (next.from && next.to && next.from > next.to) {
      setFeedback({
        error: true,
        message: "Choose an end date on or after the start date.",
      });
      return;
    }
    if (next.from) next.from = new Date(next.from + "T00:00:00").toISOString();
    if (next.to) next.to = new Date(next.to + "T23:59:59.999").toISOString();
    setFilters(next);
    setQuery(search.trim());
    setRetry((value) => value + 1);
  }

  function clearSearch() {
    setFilters({});
    setSearch("");
    setQuery("");
    setPage(0);
    setEditor(null);
    setPendingDelete(null);
    setFeedback(null);
  }

  async function runMutation(operation) {
    setBusy(true);
    setFeedback(null);
    try {
      await operation();
    } catch (error) {
      if (error.status === 401) {
        clearSession();
        await router.replace("/login");
      } else {
        setFeedback({ error: true, message: error.message });
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveMemory(fields, collectionName, selectCollection) {
    await runMutation(async () => {
      const editing = editor.mode === "edit";
      if (fields.collectionId === "new") {
        const collection = await privateRequest("/collections", {
          method: "POST",
          body: { name: collectionName },
        });
        setCollections((current) => [...current, collection]);
        selectCollection(collection.id);
        fields = { ...fields, collectionId: collection.id };
      }
      if (editing) {
        fields = Object.fromEntries(
          Object.entries(fields).filter(([key, value]) =>
            key === "tags"
              ? JSON.stringify(value) !== JSON.stringify(editor.memory.tags)
              : value !== editor.memory[key],
          ),
        );
        if (Object.keys(fields).length === 0) {
          setEditor(null);
          setFeedback({ message: "No changes to save." });
          return;
        }
      }
      await privateRequest(
        editing ? `/memories/${editor.memory.id}` : "/memories",
        {
          method: editing ? "PATCH" : "POST",
          body: fields,
        },
      );
      setEditor(null);
      setFilters({});
      setFeedback({ message: editing ? "Memory updated." : "Memory saved." });
      setSearch("");
      setQuery("");
      setPage(0);
      setRetry((value) => value + 1);
    });
  }

  function changeMemory(memory, action, body) {
    runMutation(async () => {
      const pin = action === "pin";
      await privateRequest(
        "/memories/" + memory.id + (pin ? "" : "/" + action),
        {
          method: pin ? "PATCH" : "POST",
          body,
        },
      );
      setFeedback({ message: "Memory updated." });
      setRetry((value) => value + 1);
    });
  }

  async function deleteMemory() {
    await runMutation(async () => {
      await privateRequest(`/memories/${pendingDelete.id}`, {
        method: "DELETE",
      });
      setPendingDelete(null);
      setFeedback({ message: "Memory deleted." });
      setRetry((value) => value + 1);
    });
  }

  const preferences = { ...view.user?.preferences };
  if (!collections.some((c) => c.id === preferences.defaultCollection))
    preferences.defaultCollection = null;
  function go(next) {
    if (busy || signingOut) return;
    if (next === "Memories" && section === "Advanced search") clearSearch();
    if (section !== next && ["Memories", "Advanced search"].includes(next))
      setRetry((v) => v + 1);
    setSection(next);
    setEditor(null);
    setPendingDelete(null);
    setFeedback(null);
  }
  function refresh(message) {
    clearSearch();
    setFeedback({ message });
    setRetry((v) => v + 1);
  }
  function savePreferences(patch) {
    runMutation(async () => {
      const updated = await privateRequest("/preferences", {
        method: "PUT",
        body: { ...preferences, ...patch },
      });
      setView((old) => ({
        ...old,
        user: { ...old.user, preferences: updated },
      }));
      if (patch.onboardingDone) setSection("Memories");
      setFeedback({
        message: patch.onboardingDone
          ? "Setup complete."
          : "Preferences saved.",
      });
    });
  }
  const common = {
    section,
    user: view.user,
    preferences,
    collections,
    projects,
    go,
    refresh,
    savePreferences,
    busy: busy || signingOut,
    runMutation,
    onUnauthorized,
  };

  async function signOut() {
    setSigningOut(true);
    try {
      await privateRequest("/auth/logout", { method: "POST" });
    } catch (error) {
      if (error.status !== 401) {
        setView({
          error:
            "The server could not end your session. Reconnect and try signing out again.",
        });
        setSigningOut(false);
        return;
      }
    }
    clearSession();
    setView({ loading: true });
    await router.replace("/login");
  }

  const action = (view.user || view.error) && (
    <button type="button" disabled={signingOut || busy} onClick={signOut}>
      {signingOut ? "Signing out…" : "Sign out"}
    </button>
  );

  return (
    <AccountLayout title="My vault" action={action}>
      <section
        className="vault-feed"
        data-density={preferences.density}
        aria-busy={Boolean(view.loading)}
      >
        <div className="workspace-header">
          <h1>My vault</h1>
          {view.user && <p className="vault-owner">{view.user.email}</p>}
        </div>
        {feedback && (
          <p
            className={feedback.error ? "account-error" : "account-note"}
            role={feedback.error ? "alert" : "status"}
          >
            {feedback.message}
          </p>
        )}
        {view.loading && <p role="status">Opening your vault…</p>}
        {view.error && (
          <div role="alert">
            <p>{view.error}</p>
            <button onClick={() => setRetry(retry + 1)}>Retry</button>
          </div>
        )}
        {view.user && (
          <>
            <div className="workspace-grid">
              <nav className="workspace-menu" aria-label="Vault sections">
                {navigation.map(([group, labels]) => (
                  <div key={group}>
                    <small>{group}</small>
                    {labels.map((label) => (
                      <button
                        key={label}
                        type="button"
                        disabled={busy || signingOut}
                        aria-pressed={section === label}
                        onClick={() => go(label)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                ))}
              </nav>
              <div className="workspace-main" key={section}>
                {section === "Memories" &&
                  !preferences.onboardingDone &&
                  !collections.length && (
                    <div className="vault-inset vault-section-head">
                      <div>
                        <h3>Welcome to your vault</h3>
                        <p className="account-note">
                          Save your first memory, then connect an assistant.
                        </p>
                      </div>
                      <button
                        disabled={busy}
                        onClick={() => go("Getting started")}
                      >
                        Start setup
                      </button>
                    </div>
                  )}
                {["Projects", "Collections"].includes(section) && (
                  <Organizer
                    {...common}
                    browse={(criteria) => {
                      clearSearch();
                      setFilters(criteria);
                      go("Advanced search");
                    }}
                  />
                )}
                {section === "Getting started" && (
                  <Resource path="/tool-keys" onUnauthorized={onUnauthorized}>
                    {(tools) => <SetupGuide {...common} tools={tools} />}
                  </Resource>
                )}
                {section === "Settings" && <Settings {...common} />}
                {section === "Import" && <ImportPanel {...common} />}
                {section === "Weekly digest" && <Digest {...common} />}
                {section === "Memory health" && (
                  <Health
                    {...common}
                    edit={(memory) => {
                      go("Memories");
                      setEditor({ mode: "edit", memory });
                    }}
                  />
                )}
                {section === "Graph" && (
                  <Graph
                    collections={collections}
                    onUnauthorized={onUnauthorized}
                  />
                )}
                {section === "Timeline" && (
                  <Timeline onUnauthorized={onUnauthorized} />
                )}
                {section === "Export" && (
                  <ExportPanel busy={busy} runMutation={runMutation} />
                )}
                {section === "Connected tools" && (
                  <VaultTools
                    collections={collections}
                    onUnauthorized={onUnauthorized}
                    locked={busy || signingOut}
                    setLocked={setBusy}
                  />
                )}
                {section === "Audit log" && (
                  <VaultActivity onUnauthorized={onUnauthorized} />
                )}
                {section === "Review inbox" && (
                  <VaultInbox
                    collections={collections}
                    locked={busy || signingOut}
                    setLocked={setBusy}
                    onUnauthorized={onUnauthorized}
                  />
                )}
                {["Memories", "Advanced search"].includes(section) && (
                  <div className="vault-panel vault-memory-panel">
                    {section === "Advanced search" && <h2>Advanced search</h2>}
                    <div className="vault-toolbar">
                      <form
                        className="vault-search"
                        role="search"
                        onSubmit={applySearch}
                      >
                        <label htmlFor="memory-search">Search memories</label>
                        <input
                          id="memory-search"
                          type="search"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                          maxLength={500}
                        />
                        <button type="submit" disabled={busy || signingOut}>
                          Search
                        </button>
                        <details
                          className="vault-filters"
                          open={
                            section === "Advanced search" ||
                            Boolean(Object.keys(filters).length)
                          }
                        >
                          <summary>
                            Filters {Object.keys(filters).length || ""}
                          </summary>
                          <div className="vault-options">
                            <label>
                              Scope
                              <select
                                name="collectionId"
                                defaultValue={filters.collectionId || ""}
                              >
                                <option value="">All collections</option>
                                {collections.map((c) => (
                                  <option value={c.id} key={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            {section === "Advanced search" && (
                              <>
                                <label>
                                  Project filter
                                  <select
                                    name="projectId"
                                    defaultValue={filters.projectId || ""}
                                  >
                                    <option value="">All projects</option>
                                    {projects.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <Resource
                                  path="/tool-keys"
                                  onUnauthorized={onUnauthorized}
                                >
                                  {(tools) => (
                                    <label>
                                      Captured by
                                      <select
                                        name="toolId"
                                        defaultValue={filters.toolId || ""}
                                      >
                                        <option value="">All tools</option>
                                        {tools.map((t) => (
                                          <option key={t.id} value={t.id}>
                                            {t.name}
                                            {t.revokedAt ? " (revoked)" : ""}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  )}
                                </Resource>
                                <label>
                                  Created from
                                  <input
                                    type="date"
                                    name="from"
                                    defaultValue={dateField(filters.from)}
                                  />
                                </label>
                                <label>
                                  Created through
                                  <input
                                    type="date"
                                    name="to"
                                    defaultValue={dateField(filters.to)}
                                  />
                                </label>
                              </>
                            )}
                            <label>
                              Type
                              <select
                                name="type"
                                defaultValue={filters.type || ""}
                              >
                                <option value="">All types</option>
                                {[
                                  "fact",
                                  "preference",
                                  "decision",
                                  "snippet",
                                  "project_context",
                                ].map((type) => (
                                  <option value={type} key={type}>
                                    {type.replaceAll("_", " ")}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              Tag
                              <input
                                name="tag"
                                maxLength={48}
                                defaultValue={filters.tag}
                              />
                            </label>
                            <label>
                              Visibility
                              <select
                                name="state"
                                defaultValue={filters.state || ""}
                              >
                                <option value="">Active</option>
                                <option value="archived">
                                  Archived or expired
                                </option>
                                <option value="all">All memories</option>
                              </select>
                            </label>
                          </div>
                          <button type="submit" disabled={busy || signingOut}>
                            Apply filters
                          </button>
                        </details>
                        {(query || Object.keys(filters).length > 0) && (
                          <button
                            type="button"
                            disabled={busy || signingOut}
                            onClick={clearSearch}
                          >
                            Clear search
                          </button>
                        )}
                      </form>
                      <button
                        type="button"
                        className="primary"
                        disabled={
                          busy || signingOut || Boolean(editor || pendingDelete)
                        }
                        onClick={() => {
                          setFeedback(null);
                          setEditor({ mode: "create" });
                        }}
                      >
                        New memory
                      </button>
                    </div>
                    {editor && (
                      <MemoryEditor
                        key={editor.memory?.id ?? "create"}
                        projects={projects}
                        preferences={preferences}
                        memory={editor.memory}
                        collections={collections}
                        disabled={busy || signingOut}
                        onSave={saveMemory}
                        onCancel={() => {
                          setEditor(null);
                          setFeedback(null);
                        }}
                      />
                    )}
                    {pendingDelete && (
                      <section
                        className="vault-confirm"
                        aria-labelledby="delete-memory-title"
                      >
                        <h3 id="delete-memory-title">
                          Permanently delete this memory?
                        </h3>
                        <p>{pendingDelete.title}</p>
                        <div className="vault-actions">
                          <button
                            className="vault-danger"
                            disabled={busy || signingOut}
                            onClick={deleteMemory}
                          >
                            Delete permanently
                          </button>
                          <button
                            disabled={busy || signingOut}
                            onClick={() => {
                              setPendingDelete(null);
                              setFeedback(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </section>
                    )}
                    <h2>
                      {query || Object.keys(filters).length
                        ? "Search results"
                        : "Recent memories"}
                    </h2>
                    {view.memories.length === 0 && (
                      <p className="account-note">
                        {query || Object.keys(filters).length
                          ? "No memories match your search."
                          : "No memories yet. Create one here or save it from a connected tool."}
                      </p>
                    )}
                    <div className="vault-memories">
                      {view.memories.map((memory) => (
                        <details className="vault-memory" key={memory.id}>
                          <summary>
                            {memory.pinned && <span>★ Pinned </span>}
                            <strong>{memory.title}</strong>
                            {memory.type && (
                              <span>{memory.type.replaceAll("_", " ")}</span>
                            )}
                          </summary>
                          <p className="account-note">
                            {
                              collections.find(
                                (c) => c.id === memory.collectionId,
                              )?.name
                            }{" "}
                            · {new Date(memory.updatedAt).toLocaleString()}{" "}
                            {memory.archivedAt ? "· Archived" : ""}
                          </p>
                          {memory.projectId && (
                            <p className="account-note">
                              Project ·{" "}
                              {
                                projects.find((p) => p.id === memory.projectId)
                                  ?.name
                              }
                            </p>
                          )}
                          {memory.expiresAt && (
                            <p className="account-note">
                              Expires ·{" "}
                              {new Date(memory.expiresAt).toLocaleString()}
                            </p>
                          )}
                          <p>{memory.content}</p>
                          <Related
                            id={memory.id}
                            onUnauthorized={onUnauthorized}
                          />
                          {memory.tags?.length > 0 && (
                            <ul aria-label="Tags">
                              {memory.tags.map((tag, index) => (
                                <li key={index}>{tag}</li>
                              ))}
                            </ul>
                          )}
                          <div className="vault-actions">
                            <MemoryControls
                              memory={memory}
                              disabled={
                                busy ||
                                signingOut ||
                                Boolean(editor || pendingDelete)
                              }
                              onUnauthorized={onUnauthorized}
                              changeMemory={changeMemory}
                            />
                            <button
                              disabled={
                                busy ||
                                signingOut ||
                                Boolean(editor || pendingDelete)
                              }
                              onClick={() => {
                                setFeedback(null);
                                setEditor({ mode: "edit", memory });
                              }}
                            >
                              Edit memory
                            </button>
                            <button
                              className="vault-danger"
                              disabled={
                                busy ||
                                signingOut ||
                                Boolean(editor || pendingDelete)
                              }
                              onClick={() => {
                                setFeedback(null);
                                setPendingDelete(memory);
                              }}
                            >
                              Delete memory
                            </button>
                          </div>
                        </details>
                      ))}
                    </div>
                    {(page > 0 || view.hasNext) && (
                      <div className="vault-pagination">
                        <button
                          disabled={
                            page === 0 ||
                            busy ||
                            signingOut ||
                            Boolean(editor || pendingDelete)
                          }
                          onClick={() => setPage(page - 1)}
                        >
                          Previous
                        </button>
                        <span>Page {page + 1}</span>
                        <button
                          disabled={
                            !view.hasNext ||
                            busy ||
                            signingOut ||
                            Boolean(editor || pendingDelete)
                          }
                          onClick={() => setPage(page + 1)}
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </section>
    </AccountLayout>
  );
}

function MemoryControls({ memory, disabled, onUnauthorized, changeMemory }) {
  const archived =
    memory.archivedAt ||
    (memory.expiresAt && Date.parse(memory.expiresAt) <= Date.now());
  const change = (action, body) => changeMemory(memory, action, body);
  return (
    <>
      <button
        disabled={disabled}
        onClick={() => change("pin", { pinned: !memory.pinned })}
      >
        {memory.pinned ? "Unpin" : "Pin"}
      </button>
      <button
        disabled={disabled}
        onClick={() => change(archived ? "restore" : "archive")}
      >
        {archived ? "Restore memory" : "Archive"}
      </button>
      <History
        memory={memory}
        disabled={disabled}
        onUnauthorized={onUnauthorized}
        change={change}
      />
    </>
  );
}
