import { useEffect, useRef, useState } from "react";

const newCollection = "new";

export default function MemoryEditor({
  memory,
  collections,
  projects,
  preferences,
  disabled,
  onSave,
  onCancel,
}) {
  const [collectionId, setCollectionId] = useState(
    memory?.collectionId ??
      preferences.defaultCollection ??
      collections[0]?.id ??
      newCollection,
  );
  const expires = memory?.expiresAt ? new Date(memory.expiresAt) : null;
  const localExpiry = expires
    ? new Date(expires.getTime() - expires.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
  const [error, setError] = useState("");
  const heading = useRef(null);
  useEffect(() => heading.current?.focus(), []);

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get("title")).trim();
    const content = String(fields.get("content")).trim();
    const tags = [
      ...new Set(
        String(fields.get("tags"))
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ];
    const name = String(fields.get("collectionName") ?? "").trim();
    if (
      !content ||
      (memory && !title) ||
      (collectionId === newCollection && !name)
    ) {
      setError("Fill in the required fields with more than whitespace.");
      return;
    }
    if (tags.length > 20 || tags.some((tag) => tag.length > 48)) {
      setError("Enter up to 20 tags, with at most 48 characters per tag.");
      return;
    }
    setError("");
    await onSave(
      {
        title: title || undefined,
        content,
        tags,
        collectionId,
        projectId: fields.get("projectId") || null,
        ...(fields.get("expiry") === localExpiry
          ? {}
          : {
              expiresAt: fields.get("expiry")
                ? new Date(fields.get("expiry")).toISOString()
                : null,
            }),
        type: fields.get("type"),
        importance: Number(fields.get("importance")),
      },
      name,
      setCollectionId,
    );
  }

  return (
    <form className="memory-editor" onSubmit={submit}>
      <h3 ref={heading} tabIndex={-1}>
        {memory ? "Edit memory" : "New memory"}
      </h3>
      <fieldset disabled={disabled}>
        <label>
          Title
          <input
            name="title"
            defaultValue={memory?.title}
            maxLength={200}
            required={Boolean(memory)}
            placeholder="Generate from the memory if left blank"
          />
        </label>
        <label>
          Memory text
          <textarea
            name="content"
            defaultValue={memory?.content}
            rows={5}
            maxLength={24000}
            required
          />
        </label>
        <label>
          Tags
          <input
            name="tags"
            defaultValue={memory?.tags?.join(", ")}
            maxLength={1400}
            placeholder="Separate tags with commas"
          />
        </label>
        <label>
          Collection
          <select
            name="collection"
            value={collectionId}
            onChange={(event) => setCollectionId(event.target.value)}
          >
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
            {!memory && (
              <option value={newCollection}>Create a collection</option>
            )}
          </select>
        </label>
        {collectionId === newCollection && (
          <label>
            Collection name
            <input name="collectionName" required maxLength={100} />
          </label>
        )}
        <div className="vault-options">
          <label>
            Project
            <select name="projectId" defaultValue={memory?.projectId ?? ""}>
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Expires at (local time)
            <input
              name="expiry"
              type="datetime-local"
              defaultValue={localExpiry}
            />
          </label>
          <label>
            Memory type
            <select
              name="type"
              defaultValue={memory?.type ?? preferences.defaultType}
            >
              {[
                "fact",
                "preference",
                "decision",
                "snippet",
                "project_context",
              ].map((type) => (
                <option key={type} value={type}>
                  {type.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Importance
            <input
              type="number"
              name="importance"
              min="0"
              max="5"
              required
              defaultValue={memory?.importance ?? 0}
            />
          </label>
        </div>
        <div className="vault-actions">
          <button className="primary" type="submit">
            {disabled ? "Saving…" : "Save memory"}
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
