import { useState } from "react";
import { Resource } from "./VaultWorkspace";
import { privateRequest } from "../lib/vault-session";

export function Related({ id, onUnauthorized }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="related">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        Related memories
      </button>
      {open && (
        <Resource
          path={"/memories/" + id + "/related"}
          onUnauthorized={onUnauthorized}
        >
          {(items) =>
            items.length ? (
              items.map((m) => (
                <details key={m.id} className="vault-inset">
                  <summary>{m.title}</summary>
                  <p>{m.content}</p>
                </details>
              ))
            ) : (
              <p>No shared tags or projects yet.</p>
            )
          }
        </Resource>
      )}
    </div>
  );
}

function Preview({ memory, collections, projects }) {
  return (
    <div className="vault-inset">
      <h3>{memory.title}</h3>
      <small>
        {collections.find((c) => c.id === memory.collectionId)?.name} ·{" "}
        {projects.find((p) => p.id === memory.projectId)?.name || "No project"}{" "}
        · {new Date(memory.updatedAt).toLocaleDateString()}
      </small>
      <p className="review-text">{memory.content}</p>
      <p className="account-note">{memory.tags.join(" · ")}</p>
    </div>
  );
}

function Comparison({ ids, conflict, stale, ctx, titles }) {
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(1);
  const [target, setTarget] = useState(0);
  const { busy, onUnauthorized, runMutation, refresh, edit } = ctx;
  function mutate(path, body, message, method = "POST") {
    runMutation(async () => {
      await privateRequest(path, { method, body });
      refresh(message);
    });
  }
  function merge(first, second) {
    if (
      window.confirm(
        "Keep “" +
          first.title +
          "” and archive “" +
          second.title +
          "”? Different text will be appended and tags combined.",
      )
    ) {
      mutate(
        "/memories/" + first.id + "/merge",
        { sourceId: second.id },
        "Memories merged. The source is archived.",
      );
    }
  }
  return (
    <details
      className="vault-record"
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
      }}
    >
      <summary>
        {stale
          ? "Last updated " + new Date(stale.updatedAt).toLocaleDateString()
          : conflict
            ? "Review conflict · " +
              new Date(conflict.createdAt).toLocaleDateString()
            : ids.length + " matching memories"}{" "}
        · {conflict?.firstTitle || titles?.[ids[0]] || "Memory"}
      </summary>
      {open && (
        <Resource
          path={"/memories/" + ids[target]}
          onUnauthorized={onUnauthorized}
        >
          {(first) => (
            <>
              {stale ? (
                <>
                  <Preview memory={first} {...ctx} />
                  <div className="vault-actions">
                    <button disabled={busy} onClick={() => edit(first)}>
                      Edit memory
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        mutate(
                          "/memories/" + first.id + "/archive",
                          undefined,
                          "Memory archived.",
                        )
                      }
                    >
                      Archive memory
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {ids.length > 2 && (
                    <div className="vault-options">
                      {[
                        ["First record", target, setTarget, index],
                        ["Compare with", index, setIndex, target],
                      ].map(([label, value, set, other]) => (
                        <label key={label}>
                          {label}
                          <select
                            value={value}
                            onChange={(e) => set(Number(e.target.value))}
                          >
                            {ids.map((id, i) => (
                              <option key={id} value={i} disabled={other === i}>
                                Record {i + 1} · {titles?.[id]}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}
                  <Resource
                    key={ids[index]}
                    path={"/memories/" + ids[index]}
                    onUnauthorized={onUnauthorized}
                  >
                    {(second) => (
                      <>
                        <div className="review-pair">
                          {[first, second].map((m, i) => (
                            <div key={m.id}>
                              <Preview memory={m} {...ctx} />
                              <div className="vault-actions">
                                <button disabled={busy} onClick={() => edit(m)}>
                                  Edit {i ? "second" : "first"}
                                </button>
                                {!conflict &&
                                  first.projectId === second.projectId && (
                                    <button
                                      disabled={busy}
                                      onClick={() =>
                                        merge(m, i ? first : second)
                                      }
                                    >
                                      Keep {i ? "second" : "first"} and merge
                                    </button>
                                  )}
                              </div>
                            </div>
                          ))}
                        </div>
                        {!conflict && first.projectId !== second.projectId && (
                          <p>
                            Assign these entries to the same project before
                            merging.
                          </p>
                        )}
                        {conflict && (
                          <>
                            <p className="account-note">
                              Edit an entry to correct it. Marking a review
                              resolved or dismissed keeps both memories
                              unchanged.
                            </p>
                            <div className="vault-actions">
                              {["resolved", "dismissed"].map((status) => (
                                <button
                                  key={status}
                                  disabled={busy}
                                  onClick={() =>
                                    mutate(
                                      "/conflicts/" + conflict.id,
                                      { status },
                                      "Review " + status + ".",
                                      "PATCH",
                                    )
                                  }
                                >
                                  {status === "resolved"
                                    ? "Mark resolved"
                                    : "Dismiss conflict"}
                                </button>
                              ))}
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </Resource>
                </>
              )}
            </>
          )}
        </Resource>
      )}
    </details>
  );
}

export function Health(ctx) {
  const { preferences, onUnauthorized } = ctx;
  return (
    <section className="vault-panel">
      <h2>Memory health</h2>
      <p className="account-note">
        Review active records before making changes. Stale means unchanged for
        more than {preferences.staleDays} days.
      </p>
      <Resource
        path={"/hygiene?staleDays=" + preferences.staleDays}
        onUnauthorized={onUnauthorized}
      >
        {(report) => {
          const groups = [
            ["Duplicates", report.duplicates.map((group) => group.memoryIds)],
            [
              "Similar text",
              report.nearDuplicates.map((pair) => [
                pair.firstId,
                pair.secondId,
              ]),
            ],
          ];
          return (
            <>
              <p className="vault-badge">
                {report.scanned} scanned
                {report.truncated ? " · Partial results" : ""}
              </p>
              {groups.map(([title, list]) => (
                <section key={title}>
                  <h3>
                    {title} · {list.length}
                  </h3>
                  <div className="vault-records">
                    {list.map((ids) => (
                      <Comparison
                        key={ids.join()}
                        ids={ids}
                        titles={report.titles}
                        ctx={ctx}
                      />
                    ))}
                  </div>
                </section>
              ))}
              <h3>Stale memories · {report.stale.length}</h3>
              <div className="vault-records">
                {report.stale.map((item) => (
                  <Comparison
                    key={item.memoryId}
                    ids={[item.memoryId]}
                    stale={item}
                    titles={report.titles}
                    ctx={ctx}
                  />
                ))}
              </div>
            </>
          );
        }}
      </Resource>
      <Resource path="/conflicts" onUnauthorized={onUnauthorized}>
        {(items) => {
          const open = items.filter((c) => c.status === "open");
          return (
            <>
              <h3>Open conflicts · {open.length}</h3>
              <div className="vault-records">
                {open.map((c) => (
                  <Comparison
                    key={c.id}
                    ids={[c.firstId, c.secondId]}
                    conflict={c}
                    ctx={ctx}
                  />
                ))}
              </div>
            </>
          );
        }}
      </Resource>
    </section>
  );
}

function DigestEntry({ item, onUnauthorized }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="vault-memory"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {item.title}
        <span>{item.kind}</span>
      </summary>
      {open && (
        <Resource path={"/memories/" + item.id} onUnauthorized={onUnauthorized}>
          {(m) => <p>{m.content}</p>}
        </Resource>
      )}
    </details>
  );
}
export function Digest({ onUnauthorized }) {
  return (
    <section className="vault-panel">
      <h2>Weekly digest</h2>
      <p className="account-note">
        New and changed memories from completed weeks, grouped by the end of
        each reporting period in UTC.
      </p>
      <Resource path="/reports" onUnauthorized={onUnauthorized}>
        {(reports) => {
          const weeks = reports.filter((row) => row.kind === "digest");
          return weeks.length ? (
            weeks.map(({ period, report }) => (
              <article className="vault-record" key={period}>
                <h3>Week ending before {period.slice(0, 10)}</h3>
                <p>
                  {report.entries.filter((m) => m.kind === "new").length} new ·{" "}
                  {report.entries.filter((m) => m.kind === "changed").length}{" "}
                  changed{report.truncated ? " · Showing the first 100" : ""}
                </p>
                <div className="vault-memories">
                  {report.entries.map((m) => (
                    <DigestEntry
                      key={m.id}
                      item={m}
                      onUnauthorized={onUnauthorized}
                    />
                  ))}
                </div>
              </article>
            ))
          ) : (
            <p>
              Your first report will appear after the worker runs its weekly
              check.
            </p>
          );
        }}
      </Resource>
    </section>
  );
}
