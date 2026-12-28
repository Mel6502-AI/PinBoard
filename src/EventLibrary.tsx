import { useEffect, useState, type CSSProperties, type DragEvent, type FormEvent } from "react";
import {
  Archive, ArchiveRestore, ArrowUpDown, ChevronRight, CirclePlus, Copy,
  Ellipsis, Folder, FolderInput, FolderPlus, Info, Lightbulb, ListChecks, MonitorPlay, Palette,
  Pencil, Plus, RotateCcw, Search, Trash2,
} from "lucide-react";
import { activityType, api, studioPath, useResource, type Activity, type LiveSession } from "./api";
import { Dialog, ErrorBox, Header } from "./ui";
import { ActivityArt } from "./ActivityArt";

export type LibraryItem = {
  id: string; kind: "folder" | "event"; name: string; parentId: string | null;
  archivedAt: string | null; trashedAt: string | null; expiresAt: string | null;
  trashRoot: string | null; createdAt: string; updatedAt: string;
  type: string | null; state: string | null; responseCount: number;
};
type Item = LibraryItem;
type View = "events" | "archive" | "bin";
type Action = "folder" | "rename" | "move" | "menu" | "info" | "trash" | "archive";
type LibraryDialog = { kind: Action; item?: Item };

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

export function EventLibrary() {
  const live = useResource<LiveSession>("/api/relay/session", 5000);
  const activeId = live.data?.activityId;
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<View>("events");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [sort, setSort] = useState("updated");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<LibraryDialog | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dragged, setDragged] = useState<Item | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  async function load() {
    try {
      const data = await api<{ items: Item[] }>("/api/library");
      setItems(data.items);
      setError("");
    } catch { setError("Couldn’t load your events. Check that PinBoard is running."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function change(item: Item, action: string, extra = {}) {
    setBusy(true);
    try {
      await api("/api/library/" + item.id, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      if (action === "move" && "parentId" in extra && typeof extra.parentId === "string") {
        const id = extra.parentId;
        setExpanded(prev => ({ ...prev, [id]: true }));
      }
      await load();
      live.refresh();
      setDialog(null);
    } catch { setError("Couldn’t update this item. Check the destination folder and try again."); }
    finally { setBusy(false); }
  }

  async function saveDialog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialog) return;
    const data = new FormData(event.currentTarget);
    if ((dialog.kind === "trash" || dialog.kind === "archive") && dialog.item) {
      await change(dialog.item, dialog.kind);
      return;
    }
    if (dialog.kind !== "move" && !String(data.get("name") ?? "").trim()) {
      setError("Enter a name.");
      return;
    }
    if (dialog.kind === "move" && dialog.item) {
      await change(dialog.item, "move", { parentId: data.get("parentId") || null });
    } else if (dialog.kind === "rename" && dialog.item) {
      await change(dialog.item, "rename", { name: data.get("name") });
    } else {
      setBusy(true);
      try {
        await api("/api/library/folders", {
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
  function switchView(next: View) { setView(next); setExpanded({}); setSort("updated"); setError(""); setQuery(""); }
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

  function startDrag(event: DragEvent<HTMLLIElement>, item: Item) {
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

function open(kind: Action, item?: Item) {
    setError("");
    setDialog({ kind, item });
  }

  async function duplicate(item: Item) {
    setBusy(true);
    try {
      const copy = await api<Activity>("/api/activities/" + item.id + "/duplicate", { method: "POST" });
      window.location.assign(studioPath(copy.id) + "&panel=edit");
    } catch {
      setError("Couldn’t duplicate this activity. Try again.");
      setBusy(false);
    }
  }

  const selected = dialog?.item;
  const affected = selected && activeId && descendants(selected.id).includes(activeId);
  const isEvent = selected?.kind === "event";
  const empty = view === "bin" ? "The bin is empty" : view === "archive" ? "No archived activities" : "Your saved activities will appear here.";
  const dialogTitle = dialog && {
    folder: selected ? "New subfolder" : "New folder", rename: "Rename", move: "Move to folder",
    menu: selected?.name ?? "", info: "Details", archive: "Archive activity?", trash: "Move to bin?",
  }[dialog.kind];
  function folderName(item: Item): string {
    const parent = items.find(other => other.id === item.parentId);
    return (parent ? folderName(parent) + " / " : "") + item.name;
  }
  return <>
    <Header>
      {activeId && <a className="status live" href={studioPath(activeId)}>Live activity <ChevronRight /></a>}
    </Header>
    <main className="wrap library">
      <h1>Start an activity</h1>
      <div className="starters">
        {(["brainstorm", "mcq"] as const).map(type => <a key={type} className={"starter " + type} href={"/studio?new=1&type=" + type}>
          <ActivityArt type={type} />
          <div><h2>{activityType(type)}</h2>
            <p>{type === "mcq" ? "Run a poll or a quick quiz." : "Turn answers into a word cloud."}</p>
          </div><span className="starter-plus"><Plus /></span>
        </a>)}
      </div>
      <section aria-labelledby="library-title">
        <div className="spread library-title">
          <h2 id="library-title">Library</h2>
          {view === "events" && <button className="button subtle" onClick={() => open("folder")}><FolderPlus />New folder</button>}
        </div>
        <div className="spread library-tools">
          <div className="tabs" role="group" aria-label="Library view">
            <button aria-pressed={view === "events"} onClick={() => switchView("events")} {...folderDropProps(null)}>Activities</button>
            <button aria-pressed={view === "archive"} onClick={() => switchView("archive")}>Archive</button>
            <button aria-pressed={view === "bin"} onClick={() => switchView("bin")}>Bin{binned > 0 && <span>{binned}</span>}</button>
          </div>
          <div className="library-controls">
            <div className="search"><Search />
              <input aria-label="Search library" type="search" placeholder="Search library" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <div className="sort"><ArrowUpDown />
              <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>
                <option value="updated">Last edited</option><option value="name">Name</option>
                <option value="created">Date created</option><option value="type">Activity type</option>
                {view === "bin" && <option value="expires">Expiry date</option>}
              </select>
            </div>
          </div>
        </div>
        {view === "bin" && <p className="library-note">Items are deleted permanently after one month. Restore a folder to recover its contents.</p>}
        {view === "archive" && <p className="library-note">Archived activities keep their answers. Unarchive an activity to use it again.</p>}
        {error && !dialog && <ErrorBox retry={load}>{error}</ErrorBox>}
        <ul className="library-list">
          {rows.map(({ item, depth }) => {
            const folder = item.kind === "folder";
            const editable = view === "events" && !folder;
            const Icon = folder ? Folder : item.type === "mcq" ? ListChecks : Lightbulb;
            const sub = folder ? childCount(item) : activityType(item.type);
            const count = item.responseCount + (item.responseCount === 1 ? " answer" : " answers");
            return <li key={item.id} draggable={view === "events" && !busy} onDragStart={event => startDrag(event, item)} onDragEnd={endDrag}
              data-dragging={dragged?.id === item.id || undefined} {...(folder ? folderDropProps(item) : {})}
              style={{ "--depth": Math.min(depth, 5) } as CSSProperties}>
              <div className={"type-icon " + (item.type ?? "folder")}><Icon /></div>
              <div className="row-name">
                {folder ? <button aria-expanded={isExpanded(item)} onClick={() => toggleFolder(item)}>{item.name}<ChevronRight /></button> :
                  editable ? <a draggable={false} href={studioPath(item.id)}>{item.name}</a> : <strong>{item.name}</strong>}
                <small>{sub}{!folder && <span> · {count}</span>}{view === "bin" && " · Expires " + date(item.expiresAt!)}</small>
              </div>
              {activeId === item.id ? <span className="status live">Live</span> : <span className="row-count">{!folder && count}</span>}
              <span className="row-date">{view === "bin" ? "Expires " + date(item.expiresAt!) : date(item.updatedAt)}</span>
              <div className="row-actions">
                {editable && <a className="icon-button" draggable={false} title="Present" aria-label={"Present " + item.name} href={studioPath(item.id) + "&present=1"}><MonitorPlay /></a>}
                {view === "archive" && <button className="button subtle" disabled={busy} onClick={() => void change(item, "unarchive")}><ArchiveRestore />Unarchive</button>}
                {view === "bin" && item.trashRoot === item.id && <button className="button subtle" disabled={busy} onClick={() => void change(item, "restore")}><RotateCcw />Restore</button>}
                <button className="icon-button" aria-label={"More actions for " + item.name} onClick={() => open("menu", item)}><Ellipsis /></button>
              </div>
            </li>;
          })}
        </ul>
        {!rows.length && !error && <div className="empty">
          <p role="status">{loading ? "Loading activities…" : search ? "No matching activities or folders" : empty}</p>
          {search && <button className="text-button" onClick={() => setQuery("")}>Clear search</button>}
        </div>}
      </section>
    </main>
    {dialog && <Dialog key={dialog.kind} title={dialogTitle!} close={() => setDialog(null)} busy={busy}>
      {dialog.kind === "menu" && selected ? <div className="actions">
        {view === "events" && (isEvent ? <>
          <a href={studioPath(selected.id) + "&panel=edit"}><Pencil />Edit question</a>
          <a href={studioPath(selected.id) + "&panel=style"}><Palette />Board style</a>
          <button disabled={busy} onClick={() => void duplicate(selected)}><Copy />Duplicate</button>
        </> : <>
          <a href={"/studio?new=1&folder=" + selected.id}><CirclePlus />New activity here</a>
          <button onClick={() => open("folder", selected)}><FolderPlus />New subfolder</button>
        </>)}
        {view !== "bin" && <>
          <button onClick={() => open("rename", selected)}><Pencil />Rename</button>
          <button onClick={() => open("move", selected)}><FolderInput />Move to folder</button>
        </>}
        <button onClick={() => open("info", selected)}><Info />Details</button>
        {isEvent && view === "events" && <button onClick={() => affected ? open("archive", selected) : void change(selected, "archive")}><Archive />Archive</button>}
        {view !== "bin" && <button className="danger-text" onClick={() => open("trash", selected)}><Trash2 />Move to bin</button>}
      </div> : dialog.kind === "info" && selected ? <dl className="meta">
        <dt>Name</dt><dd>{folderName(selected)}</dd>
        <dt>Created</dt><dd>{date(selected.createdAt)}</dd><dt>Last edited</dt><dd>{date(selected.updatedAt)}</dd>
        {selected.trashedAt && <><dt>Discarded</dt><dd>{date(selected.trashedAt)}</dd><dt>Expires</dt><dd>{date(selected.expiresAt!)}</dd></>}
        {selected.archivedAt && <><dt>Archived</dt><dd>{date(selected.archivedAt)}</dd></>}
        <dt>ID</dt><dd>{selected.id}</dd>
      </dl> : <form className="stack" onSubmit={saveDialog}>
        {dialog.kind === "trash" || dialog.kind === "archive" ? <p>
          {affected && "This ends the live session. "}
          {dialog.kind === "archive" ? "You can unarchive this activity anytime." :
            "You can restore “" + selected?.name + "” and its contents for one month."}
        </p> : dialog.kind === "move" ? <label>Destination
          <select data-focus name="parentId" defaultValue={selected?.parentId ?? ""}>
            <option value="">Library</option>
            {destinationFolders.map(item => <option key={item.id} value={item.id}>{folderName(item)}</option>)}
          </select>
        </label> : <label>Name<input data-focus name="name" required maxLength={120} defaultValue={dialog.kind === "rename" ? selected?.name : ""} /></label>}
        <div className="form-buttons">
          <button type="button" className="button subtle" disabled={busy} onClick={() => setDialog(null)}>Cancel</button>
          <button className={"button " + (dialog.kind === "trash" ? "danger" : "primary")} disabled={busy}>
            {busy ? "Saving…" : dialog.kind === "trash" ? "Move to bin" : dialog.kind === "archive" ? "Archive" : dialog.kind === "folder" ? "Create folder" : "Save"}
          </button>
        </div>
      </form>}
      {error && <ErrorBox>{error}</ErrorBox>}
    </Dialog>}
  </>;
}
