import { CSSProperties, DragEvent, FormEvent, ReactNode, useEffect, useState } from "react";

export type LibraryItem = {
  id: string; kind: "folder" | "event"; name: string; parentId: string | null;
  archivedAt: string | null; trashedAt: string | null; expiresAt: string | null;
  trashRoot: string | null; createdAt: string; updatedAt: string;
  type: string | null; state: string | null; responseCount: number;
};
type Item = LibraryItem;
type Request = <T>(path: string, options?: RequestInit) => Promise<T>;
type View = "events" | "archive" | "bin";
type Dialog = { kind: "folder" | "rename" | "move"; item?: Item };
type IconName = "folder" | "event" | "bin" | "archive" | "edit" | "plus" | "move" | "restore" | "grip" | "chevron";

export function LibraryIcon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    folder: "M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11H3V7Z",
    event: "M6 3h9l4 4v14H6V3Zm8 0v5h5M9 12h7M9 16h5",
    bin: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
    archive: "M4 4h16v4H4V4Zm2 4v12h12V8M10 12h4",
    edit: "m5 16-1 4 4-1L20 7l-3-3L5 16Zm10-10 3 3",
    plus: "M12 4v16M4 12h16",
    move: "M3 7V4h7l2 3h9v13H3V7Zm6 7h8m-3-3 3 3-3 3",
    restore: "M5 9a8 8 0 1 1-1 7M5 4v5h5",
    grip: "M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01",
    chevron: "m9 5 7 7-7 7",
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

const date = (value: string) => new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

export function groupLibraryItems(items: LibraryItem[], view: View = "events", sort = "updated") {
  const ordered = items.filter((item) => {
    if (view === "archive") return Boolean(item.archivedAt) && !item.trashedAt;
    if (view === "bin") return Boolean(item.trashedAt);
    return !item.trashedAt && !item.archivedAt;
  }).sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    if (sort === "name") return a.name.localeCompare(b.name);
    if (sort === "created") return b.createdAt.localeCompare(a.createdAt);
    if (sort === "expires") return (a.expiresAt ?? "").localeCompare(b.expiresAt ?? "");
    if (sort === "type") return (a.type ?? "").localeCompare(b.type ?? "") || a.name.localeCompare(b.name);
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  const childrenByParent = new Map<string | null, Item[]>();
  for (const item of ordered) {
    const isRoot = view === "archive" || (view === "bin" && item.trashRoot === item.id);
    const parentId = isRoot ? null : item.parentId;
    const siblings = childrenByParent.get(parentId) ?? [];
    siblings.push(item);
    childrenByParent.set(parentId, siblings);
  }
  return childrenByParent;
}

export function EventLibrary({ brand, request }: { brand: ReactNode; request: Request }) {
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<View>("events");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState("updated");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [info, setInfo] = useState<string | null>(null);
  const [dragged, setDragged] = useState<Item | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  async function load() {
    try {
      const data = await request<{ items: Item[] }>("/api/library");
      setItems(data.items);
      setError("");
    } catch { setError("Couldn’t load your events. Check that PinBoard is running."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function change(item: Item, action: string, extra = {}) {
    setBusy(true);
    try {
      await request("/api/library/" + item.id, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      await load();
      setDialog(null);
    } catch { setError("Couldn’t update this item. Check the destination folder and try again."); }
    finally { setBusy(false); }
  }

  async function saveDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    const data = new FormData(event.currentTarget);
    if (dialog.kind === "move" && dialog.item) {
      await change(dialog.item, "move", { parentId: data.get("parentId") || null });
    } else if (dialog.kind === "rename" && dialog.item) {
      await change(dialog.item, "rename", { name: data.get("name") });
    } else {
      setBusy(true);
      try {
        await request("/api/library/folders", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: data.get("name"), parentId: dialog.item?.id ?? null }),
        });
        if (dialog.item) {
          const parentId = dialog.item.id;
          setExpanded((previous) => ({ ...previous, [parentId]: true }));
        }
        await load();
        setDialog(null);
      } catch { setError("Couldn’t create the folder. Please try again."); }
      finally { setBusy(false); }
    }
  }
  function switchView(next: View) { setView(next); setExpanded({}); setInfo(null); setQuery(""); }
  function descendants(id: string): string[] {
    return [id, ...items.filter((item) => item.parentId === id).flatMap((item) => descendants(item.id))];
  }
  const excluded = dialog?.kind === "move" && dialog.item ? descendants(dialog.item.id) : [];
  const destinationFolders = items.filter((item) => item.kind === "folder" && !item.trashedAt && !item.archivedAt && !excluded.includes(item.id));
  const childrenByParent = groupLibraryItems(items, view, sort);
  function children(parentId: string | null) { return childrenByParent.get(parentId) ?? []; }
  const search = query.trim().toLocaleLowerCase();
  function matches(item: Item): boolean {
    return item.name.toLocaleLowerCase().includes(search) || children(item.id).some(matches);
  }
  function isExpanded(item: Item) {
    const key = search ? search + ":" + item.id : item.id;
    return expanded[key] ?? (Boolean(search) && children(item.id).some(matches));
  }
  function toggleFolder(item: Item) {
    const key = search ? search + ":" + item.id : item.id;
    setExpanded((previous) => ({ ...previous, [key]: !isExpanded(item) }));
  }
  function visibleRows(parentId: string | null, depth = 0): { item: Item; depth: number }[] {
    return children(parentId).filter(matches).flatMap((item) => [
      { item, depth },
      ...(item.kind === "folder" && isExpanded(item) ? visibleRows(item.id, depth + 1) : []),
    ]);
  }
  const rows = visibleRows(null);
  const binned = items.filter((item) => item.trashRoot === item.id).length;
  function childCount(item: Item) {
    const count = children(item.id).length;
    return count + (count === 1 ? " item" : " items");
  }

  function endDrag() {
    setDragged(null);
    setDropTarget(null);
  }

  function startDrag(event: DragEvent<HTMLTableRowElement>, item: Item) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-pinboard-item", item.id);
    setDragged(item);
  }

  const invalidDestinations = dragged?.kind === "folder" ? descendants(dragged.id) : [];
  function folderDropProps(destination: Item | null) {
    const parentId = destination?.id ?? null;
    if (!dragged || view !== "events" || busy || parentId === dragged.parentId ||
        (destination && (destination.trashedAt || destination.archivedAt || invalidDestinations.includes(destination.id)))) return {};
    const target = parentId ?? "root";
    function allowDrop(event: DragEvent) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropTarget(target);
    }
    return {
      "data-drop-target": dropTarget === target ? "active" : "available",
      onDragEnter: allowDrop,
      onDragOver: allowDrop,
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget((active) => active === target ? null : active);
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        const id = event.dataTransfer.getData("application/x-pinboard-item");
        endDrag();
        if (id === dragged.id) void change(dragged, "move", { parentId });
      },
    };
  }

  return <main className="event-library">
    <header className="library-brand"><a href="/" aria-label="PinBoard home">{brand}</a></header>
    <div className="library-heading"><div><h1>Your events.</h1></div><a className="button button-primary" href="/studio?new=1"><LibraryIcon name="plus" />Create event</a></div>
    <section className="library-browser" aria-label="Event library">
      <div className="library-toolbar">
        <div className="library-views" role="group" aria-label="Library view">
          <button aria-pressed={view === "events"} onClick={() => switchView("events")} {...folderDropProps(null)}>Events</button>
          <button aria-pressed={view === "archive"} onClick={() => switchView("archive")}><LibraryIcon name="archive" />Archive</button>
          <button aria-pressed={view === "bin"} onClick={() => switchView("bin")}><LibraryIcon name="bin" />Bin{binned > 0 && <span>{binned}</span>}</button>
        </div>
        <div className="library-controls">
          <input aria-label="Search library" type="search" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
          <label>Sort by<select value={sort} onChange={(event) => setSort(event.target.value)}><option value="updated">Last modified</option><option value="name">Name</option><option value="created">Date created</option><option value="type">Event type</option>{view === "bin" && <option value="expires">Expiry date</option>}</select></label>
          {view === "events" && <button className="folder-create" aria-label="Create folder" onClick={() => { setError(""); setDialog({ kind: "folder" }); }}><LibraryIcon name="folder" />Create folder</button>}
        </div>
      </div>
      {view === "bin" && <p className="bin-notice">Items stay in the bin for one month, then are permanently deleted. Restore a folder to recover the events inside it.</p>}
      {view === "archive" && <p className="bin-notice">Archived events keep their settings and answers. Unarchive an event to use it again.</p>}
      {error && !dialog && <p className="library-error" role="alert">{error}<button onClick={() => void load()}>Retry</button></p>}
      <div className="library-table-wrap"><table className="library-table"><thead><tr><th>Name</th><th>Details</th><th>{view === "bin" ? "Expires" : "Modified"}</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
        {rows.map(({ item, depth }) => <tr key={item.id} draggable={view === "events" && !busy} onDragStart={(event) => startDrag(event, item)} onDragEnd={endDrag} data-dragging={dragged?.id === item.id || undefined} {...(item.kind === "folder" ? folderDropProps(item) : {})}>
          <td><div className="library-name" style={{ "--folder-depth": depth } as CSSProperties}>
            {view === "events" && <span className="library-grip" title="Drag into a folder"><LibraryIcon name="grip" /></span>}
            {item.kind === "folder" ? <button className="library-folder-toggle" aria-expanded={isExpanded(item)} onClick={() => toggleFolder(item)}>
              <LibraryIcon name="chevron" /><LibraryIcon name="folder" />{item.name}
            </button> : <><LibraryIcon name="event" />{item.trashedAt || item.archivedAt ? <span>{item.name}</span> : <a draggable={false} href={"/studio?activity=" + item.id + "&present=1"}>{item.name}</a>}</>}
          </div>
            {info === item.id && <dl className="item-metadata"><div><dt>Created</dt><dd>{date(item.createdAt)}</dd></div><div><dt>Modified</dt><dd>{date(item.updatedAt)}</dd></div>{item.trashedAt && <><div><dt>Discarded</dt><dd>{date(item.trashedAt)}</dd></div><div><dt>Expires</dt><dd>{date(item.expiresAt!)}</dd></div></>}{item.archivedAt && <div><dt>Archived</dt><dd>{date(item.archivedAt)}</dd></div>}<div><dt>ID</dt><dd>{item.id}</dd></div></dl>}
          </td>
          <td className="library-detail">{item.kind === "folder" ? childCount(item) : <>{item.type === "mcq" ? "Multiple choice" : "Brainstorm"}<small>{item.responseCount} {item.responseCount === 1 ? "answer" : "answers"}{item.state === "open" ? " · Open" : ""}</small></>}</td>
          <td className="library-date">{date(view === "bin" ? item.expiresAt! : item.updatedAt)}</td>
          <td><div className="library-row-actions">
            {view !== "bin" && item.kind === "event" && !item.archivedAt && <><a draggable={false} title="Configure event" aria-label={"Configure " + item.name} href={"/studio?activity=" + item.id + "&panel=style"}><LibraryIcon name="edit" /></a><a draggable={false} className="edit-event" href={"/studio?activity=" + item.id + "&panel=edit"}>Edit</a></>}
            {view !== "bin" && item.kind === "event" && <button disabled={busy} title={item.archivedAt ? "Unarchive event" : "Archive event"} aria-label={(item.archivedAt ? "Unarchive " : "Archive ") + item.name} onClick={() => void change(item, item.archivedAt ? "unarchive" : "archive")}><LibraryIcon name="archive" />{item.archivedAt && <span>Unarchive</span>}</button>}
            {view !== "bin" && <button disabled={busy} title="Move to bin" aria-label={"Move " + item.name + " to bin"} onClick={() => void change(item, "trash")}><LibraryIcon name="bin" /></button>}
            {view === "bin" && item.trashRoot === item.id && <button disabled={busy} onClick={() => void change(item, "restore")}><LibraryIcon name="restore" /><span>Restore</span></button>}
            <details className="library-more"><summary aria-label={"More actions for " + item.name}>•••</summary><div><button onClick={() => setInfo(info === item.id ? null : item.id)}>Metadata</button>{view !== "bin" && <><button onClick={() => setDialog({ kind: "rename", item })}>Rename</button><button onClick={() => setDialog({ kind: "move", item })}>Move to folder…</button></>}{view === "events" && item.kind === "folder" && <>
              <button onClick={() => { setError(""); setDialog({ kind: "folder", item }); }}>Create subfolder</button>
              <a href={"/studio?new=1&folder=" + item.id} draggable={false}>Create event here</a>
            </>}</div></details>
          </div></td>
        </tr>)}
      </tbody></table>
      {!rows.length && <div className="library-empty"><LibraryIcon name={view === "bin" ? "bin" : "folder"} /><h2>{loading ? "Loading your events…" : query ? "No matching items" : view === "bin" ? "The bin is empty" : view === "archive" ? "No archived events" : "Your next event starts here"}</h2><p>{view === "events" && !query && !loading ? "Create an event or folder to get started." : ""}</p></div>}
      </div>
      <footer className="library-status">{rows.length} {rows.length === 1 ? "item" : "items"}<span>Saved on this Mac</span></footer>
    </section>
    {dialog && <dialog ref={(element) => { if (element && !element.open) element.showModal(); }} onCancel={(event) => { if (busy) event.preventDefault(); else setDialog(null); }} aria-labelledby="library-dialog-title" className="library-dialog"><form onSubmit={saveDialog}><h2 id="library-dialog-title">{dialog.kind === "folder" ? "Create folder" : dialog.kind === "rename" ? "Rename " + dialog.item?.name : "Move " + dialog.item?.name}</h2>
      {dialog.kind === "move" ? <label>Destination<select autoFocus name="parentId" defaultValue={dialog.item?.parentId ?? ""}><option value="">All events</option>{destinationFolders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label> : <label>Name<input autoFocus name="name" required maxLength={120} defaultValue={dialog.item?.name ?? ""} /></label>}
      {error && <p role="alert">{error}</p>}
      <div><button type="button" className="button" disabled={busy} onClick={() => setDialog(null)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? "Saving…" : dialog.kind === "folder" ? "Create folder" : "Save"}</button></div>
    </form></dialog>}
  </main>;
}
