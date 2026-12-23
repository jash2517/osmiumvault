import { useEffect, useState } from "react";
import { privateRequest } from "../lib/vault-session";

function Resource({ path, onUnauthorized, children }) {
  const [result, setResult] = useState({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setResult({});
    privateRequest(path)
      .then((data) => {
        if (active) setResult({ data });
      })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) onUnauthorized();
        else setResult({ error: error.message });
      });
    return () => {
      active = false;
    };
  }, [path, retry, onUnauthorized]);
  if (result.error)
    return (
      <p role="alert">
        {result.error}{" "}
        <button onClick={() => setRetry(retry + 1)}>Retry</button>
      </p>
    );
  if (!result.data) return <p role="status">Loading…</p>;
  return children(result.data);
}

export function History({ memory, onUnauthorized, change, disabled }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Version history
      </button>
      {open && (
        <div className="revision-list">
          <Resource
            path={`/memories/${memory.id}/versions`}
            onUnauthorized={onUnauthorized}
          >
            {({ revision, versions }) => (
              <>
                <p className="account-note">Current version {revision}</p>
                {versions
                  .filter((v) => v.revision !== revision)
                  .map((v) => (
                    <article key={v.revision}>
                      <small>
                        Version {v.revision} ·{" "}
                        {new Date(v.createdAt).toLocaleString()}
                      </small>
                      <h4>{v.snapshot.title}</h4>
                      <p>{v.snapshot.content}</p>
                      <button
                        disabled={disabled}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Restore this version, including its collection and archive status?",
                            )
                          )
                            change("undo", { revision: v.revision });
                        }}
                      >
                        Restore version {v.revision}
                      </button>
                    </article>
                  ))}
                {revision === 1 && <p>No previous versions.</p>}
              </>
            )}
          </Resource>
        </div>
      )}
    </>
  );
}

function Constellation({ graph, onUnauthorized }) {
  const [focus, setFocus] = useState(graph.nodes[0]?.id);
  if (!focus) return <p>No active memories in this view.</p>;
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const links = graph.links
    .filter((link) => link.source === focus || link.target === focus)
    .map((link) => ({
      node: nodes.get(link.source === focus ? link.target : link.source),
      labels: [...new Set([...link.tags, ...link.entities])],
    }));
  const orbit = links.slice(0, 12);
  return (
    <>
      <p className="account-note">
        {nodes.size} memories · {graph.links.length} links by shared tags and
        entities{graph.truncated ? " · Latest 200 only" : ""}
      </p>
      <label>
        Focus memory
        <select
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
        >
          {graph.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.title}
            </option>
          ))}
        </select>
      </label>
      <div className="vault-orbit">
        <svg viewBox="0 0 300 300" aria-hidden="true">
          <circle
            cx="150"
            cy="150"
            r="120"
            fill="none"
            stroke="var(--line)"
            strokeDasharray="2 6"
          />
          {orbit.map(({ node }, i) => {
            const angle = (i * 2 * Math.PI) / orbit.length - Math.PI / 2;
            const x = 150 + 120 * Math.cos(angle),
              y = 150 + 120 * Math.sin(angle);
            return (
              <g
                key={node.id}
                onClick={() => setFocus(node.id)}
                style={{ cursor: "pointer" }}
              >
                <title>{node.title}</title>
                <path
                  d={`M150 150 L${x} ${y}`}
                  stroke="var(--ice)"
                  opacity=".43"
                />
                <circle
                  cx={x}
                  cy={y}
                  r="14"
                  fill="#112634"
                  stroke="var(--ice)"
                />
                <text
                  x={x}
                  y={y + 4}
                  textAnchor="middle"
                  fontSize="12"
                  fill="white"
                >
                  {i + 1}
                </text>
              </g>
            );
          })}
          <circle
            cx="150"
            cy="150"
            r="9"
            fill="var(--gold)"
            style={{ filter: "drop-shadow(0 0 9px var(--gold))" }}
          />
        </svg>
        <div>
          <Resource
            key={focus}
            path={"/memories/" + focus}
            onUnauthorized={onUnauthorized}
          >
            {(item) => (
              <>
                <h3>{item.title}</h3>
                <p>{item.content}</p>
              </>
            )}
          </Resource>
          <h4>{links.length} related memories</h4>
          {links.length > 12 && <small>First 12 shown on the graph</small>}
          {links.map(({ node, labels }, i) => (
            <button key={node.id} onClick={() => setFocus(node.id)}>
              {i + 1}. {node.title}
              <br />
              <span className="account-note">{labels.join(" · ")}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export function Graph({ collections, onUnauthorized }) {
  const [collection, setCollection] = useState("");
  return (
    <section className="memory-editor">
      <h2>Memory graph</h2>
      <label>
        Collection
        <select
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
        >
          <option value="">All collections</option>
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <Resource
        key={collection}
        path={
          "/graph?limit=200" + (collection ? "&collectionId=" + collection : "")
        }
        onUnauthorized={onUnauthorized}
      >
        {(graph) => (
          <Constellation graph={graph} onUnauthorized={onUnauthorized} />
        )}
      </Resource>
    </section>
  );
}

export function Timeline({ onUnauthorized }) {
  const [page, setPage] = useState(0);
  return (
    <section className="vault-panel">
      <h2>Timeline</h2>
      <p className="account-note">
        Latest update to each memory, including archived entries.
      </p>
      <Resource
        key={page}
        path={`/memories?state=all&order=updated&limit=25&offset=${page * 24}`}
        onUnauthorized={onUnauthorized}
      >
        {(items) => (
          <div className="vault-memories">
            {!items.length && <p>No memories on this page.</p>}
            {items.slice(0, 24).map((item) => (
              <details className="vault-memory" key={item.id}>
                <summary>
                  <strong>{item.title}</strong>
                  <span>
                    {new Date(item.updatedAt).toLocaleString()} · v
                    {item.revision}
                    {item.archivedAt ? " · Archived" : ""}
                  </span>
                </summary>
                <p>{item.content}</p>
              </details>
            ))}
            <div className="vault-actions">
              {page > 0 && (
                <button onClick={() => setPage(page - 1)}>Previous</button>
              )}
              {items.length > 24 && (
                <button onClick={() => setPage(page + 1)}>Next</button>
              )}
            </div>
          </div>
        )}
      </Resource>
    </section>
  );
}

export function ExportPanel({ runMutation, busy }) {
  function download(format) {
    runMutation(async () => {
      const blob = await privateRequest("/export/" + format, {
        download: true,
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "osmiumvault." + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    });
  }
  return (
    <section className="memory-editor">
      <h2>Export your vault</h2>
      <p className="account-note">
        Download all collections and memories for this account. Keep the
        downloaded file private.
      </p>
      <div className="vault-actions">
        <button disabled={busy} onClick={() => download("json")}>
          Download JSON
        </button>
        <button disabled={busy} onClick={() => download("md")}>
          Download Markdown
        </button>
      </div>
    </section>
  );
}
