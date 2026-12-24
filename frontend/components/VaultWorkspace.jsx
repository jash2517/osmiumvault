import { useEffect, useState } from "react";
import { privateRequest } from "../lib/vault-session";

export function Resource({ path, onUnauthorized, children }) {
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
  const [selected, setSelected] = useState("");
  const [target, setTarget] = useState("");
  const [links, setLinks] = useState(graph.links);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [zoom, setZoom] = useState(1);
  const columns = Math.max(1, Math.ceil(Math.sqrt(graph.nodes.length)));
  const width = Math.max(272, columns * 145 + 64);
  const height = Math.max(
    360,
    Math.ceil(graph.nodes.length / columns) * 116 + 90,
  );
  const positions = new Map(
    graph.nodes.map((node, index) => [
      node.id,
      {
        x:
          columns === 1
            ? width / 2
            : 91 + (index % columns) * 145 + Math.sin(index * 2) * 18,
        y:
          graph.nodes.length === 1
            ? height / 2
            : 85 + Math.floor(index / columns) * 116 + Math.cos(index * 3) * 22,
      },
    ]),
  );
  const neighbors = links.flatMap(({ source, target }) =>
    source === selected ? [target] : target === selected ? [source] : [],
  );
  const active = graph.nodes.find((node) => node.id === selected);
  const existing = neighbors.includes(target);

  async function changeLink(event) {
    event.preventDefault();
    setBusy(true);
    setStatus("");
    const [source, destination] = [selected, target].sort();
    try {
      await privateRequest("/graph/links", {
        method: existing ? "DELETE" : "PUT",
        body: { source, target: destination },
      });
      setLinks((current) =>
        existing
          ? current.filter(
              (link) => link.source !== source || link.target !== destination,
            )
          : [...current, { source, target: destination }],
      );
      setStatus(existing ? "Connection removed." : "Memories connected.");
    } catch (error) {
      if (error.status === 401) onUnauthorized();
      else setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  function selectMemory(id) {
    setSelected(id);
    setTarget("");
    setStatus("");
  }

  return (
    <div className="memory-network">
      <div className="network-toolbar">
        <span>
          {graph.nodes.length}{" "}
          {graph.nodes.length === 1 ? "memory" : "memories"} · {links.length}{" "}
          {links.length === 1 ? "connection" : "connections"}
        </span>
        <label>
          Zoom{" "}
          <input
            type="range"
            min=".5"
            max="1.5"
            step=".1"
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
      </div>
      <div
        className="network-viewport"
        tabIndex={0}
        aria-label="Scrollable memory graph"
      >
        <div
          className="network-plane"
          style={{ width: width * zoom, height: height * zoom }}
        >
          <svg
            aria-hidden="true"
            preserveAspectRatio="none"
            style={{ width: width * zoom, height: height * zoom }}
            viewBox={`0 0 ${width} ${height}`}
          >
            {links.map(({ source, target }) => {
              const a = positions.get(source);
              const b = positions.get(target);
              return (
                <line
                  key={source + target}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className={
                    source === selected || target === selected
                      ? "network-edge-active"
                      : ""
                  }
                />
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            const { x, y } = positions.get(node.id);
            return (
              <button
                key={node.id}
                type="button"
                className="network-node"
                style={{ left: x * zoom, top: y * zoom }}
                aria-pressed={selected === node.id}
                data-linked={neighbors.includes(node.id)}
                data-archived={Boolean(node.archivedAt)}
                disabled={busy}
                title={node.title}
                onClick={() => selectMemory(node.id)}
              >
                <img
                  className="network-bulb"
                  src="/memory-bulb.webp"
                  alt=""
                  width="31"
                  height="51"
                  draggable={false}
                />
                <span className="network-label">{node.title}</span>
              </button>
            );
          })}
          {!graph.nodes.length && <p>Save a memory to start your graph.</p>}
        </div>
      </div>
      {graph.nodes.length > 0 && (
        <form className="network-editor" onSubmit={changeLink}>
          <h3>{active?.title ?? "Choose a memory to connect"}</h3>
          <label>
            First memory{" "}
            <select
              value={selected}
              disabled={busy}
              onChange={(event) => selectMemory(event.target.value)}
            >
              <option value="">Choose a memory</option>
              {graph.nodes.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Second memory{" "}
            <select
              value={target}
              disabled={!selected || busy}
              onChange={(event) => {
                setTarget(event.target.value);
                setStatus("");
              }}
            >
              <option value="">Choose a memory</option>
              {graph.nodes
                .filter((node) => node.id !== selected)
                .map((node) => (
                  <option key={node.id} value={node.id}>
                    {node.title}
                    {neighbors.includes(node.id) ? " (connected)" : ""}
                  </option>
                ))}
            </select>
          </label>
          <button className="primary" disabled={!selected || !target || busy}>
            {existing ? "Remove connection" : "Connect memories"}
          </button>
          {status && <p role="status">{status}</p>}
        </form>
      )}
    </div>
  );
}

export function Graph({ collections, onUnauthorized }) {
  const [collection, setCollection] = useState("");
  return (
    <section className="vault-panel graph-panel">
      <h2>Memory graph</h2>
      <label>
        Collection{" "}
        <select
          value={collection}
          onChange={(event) => setCollection(event.target.value)}
        >
          <option value="">All collections</option>
          {collections.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <Resource
        key={collection}
        path={collection ? "/graph?collectionId=" + collection : "/graph"}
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
