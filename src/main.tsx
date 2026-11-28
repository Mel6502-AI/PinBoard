import { FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { boardVariables, defaultBoardStyle, type BoardStyle } from "./board-style";
import { StylePreferences } from "./StylePreferences";
import { EventLibrary, groupLibraryItems, LibraryIcon, type LibraryItem } from "./EventLibrary";
import logo from "./brand/pinboard-logo.svg?inline";
import favicon from "./brand/pinboard-favicon.svg?inline";
import "./styles.css";

const tabIcon = document.createElement("link");
tabIcon.rel = "icon";
tabIcon.type = "image/svg+xml";
tabIcon.href = favicon;
document.head.append(tabIcon);

type Activity = {
  id: string;
  type: "brainstorm" | "mcq";
  title: string;
  prompt: string;
  identityMode: "anonymous" | "nickname";
  state: "draft" | "open" | "closed";
  boardVisibility: "hidden" | "revealed";
  entryLimit: number | null;
  maxEntryLength: number | null;
  selectionMode: "single" | "multiple" | null;
  boardStyle: BoardStyle;
  options?: Array<{ id: string; text: string; correct?: boolean }>;
};

type Results = {
  joinedCount: number;
  respondedCount: number;
  rawResponseCount: number;
  frequencies?: Array<{ text: string; count: number }>;
  entries?: Array<{ id: string; text: string; hidden: boolean }>;
  options?: Array<{ id: string; text: string; count: number; percentage: number; correct: boolean }>;
  correctCount?: number;
  incorrectCount?: number;
};

type LiveSession = { activityId: string; roundId: string; joinToken: string; joinUrl: string; qrDataUrl: string; expiresAt: string };
type SessionRecord = { id: string; startedAt: string };

function sessionDate(record: SessionRecord) {
  return new Date(record.startedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}

function resultsPath(activityId: string, roundId = "") {
  return `/api/activities/${activityId}/results` + (roundId ? "?round=" + encodeURIComponent(roundId) : "");
}

const hostedParticipant = window.location.pathname.match(/^(\/sharedboard\/live\/[A-Za-z0-9_-]{24})\/join\/([A-Za-z0-9_-]{32})$/);

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch((hostedParticipant && path.startsWith("/api/sessions/") ? hostedParticipant[1] : "") + path, options);
  if (!response.ok) {
    const message = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
    throw new Error(message.error ?? `HTTP ${response.status}`);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

function Mark() {
  return <img className="mark" src={logo} alt="PinBoard" />;
}

function Welcome() {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const load = () => api<LiveSession | undefined>("/api/relay/session")
      .then((live) => setSession(live ?? null))
      .catch(() => setSession(null));
    void load();
    const timer = window.setInterval(load, 5000);
    return () => window.clearInterval(timer);
  }, []);

  function openStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("joinUrl") ?? "").trim();
    try {
      const url = new URL(value);
      const hosted = url.origin === "https://melvynkui.com" && /^\/sharedboard\/live\/[A-Za-z0-9_-]{24}\/join\/[A-Za-z0-9_-]{32}$/.test(url.pathname);
      const local = url.origin === window.location.origin && /^\/join\/[A-Za-z0-9_-]{32}$/.test(url.pathname);
      if (!hosted && !local) throw new Error();
      window.location.assign(url.href);
    } catch {
      setError("Paste the activity link shown on your teacher’s whiteboard.");
    }
  }

  return <main className="welcome">
    <header><Mark /></header>
    <div className="welcome-intro"><h1>A place for<br />every idea.</h1><p>Bring your class together on PinBoard.</p></div>
    <div className="welcome-sides">
      <section className="side-card students-side">
        <div className="student-preview" aria-hidden="true"><div><i /><span>Your idea…</span><b>↑</b></div></div>
        <div className="side-label"><h2>Students</h2><span aria-hidden="true">↗</span></div>
        {session ? <><p>Join the activity your teacher has opened.</p><a className="button button-primary" href={session.joinUrl}>Join current activity →</a></> :
          <><p>Scan the QR on the whiteboard, or paste your activity link.</p><form onSubmit={openStudent}><label className="sr-only" htmlFor="join-link">Activity link</label><input id="join-link" name="joinUrl" type="url" required placeholder="Paste activity link" /><button className="button" type="submit">Join →</button></form>{error && <p role="alert">{error}</p>}</>}
      </section>
    </div>
  </main>;
}

function StatusPill({ activity }: { activity: Activity }) {
  return <span className={`status status-${activity.state}`}>{activity.state}</span>;
}

function EmptyStudio({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="empty-studio">
      <span className="eyebrow">Your first room</span>
      <h1>Give every voice<br />a place to land.</h1>
      <p>Create a question, open the room, then let students scan and respond.</p>
      <button className="button button-primary" onClick={onCreate}>Create an activity <span>↗</span></button>
    </section>
  );
}

function CreateActivity({ onCreated, onCancel }: { onCreated: (activity: Activity) => void; onCancel: () => void }) {
  const [tab, setTab] = useState<"question" | "style">("question");
  const [boardStyle, setBoardStyle] = useState(defaultBoardStyle);
  const [type, setType] = useState<"brainstorm" | "mcq">("brainstorm");
  const [error, setError] = useState("");
  const [options, setOptions] = useState(["Option 1", "Option 2", "Option 3"]);
  const [correct, setCorrect] = useState<number[]>([]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const common = {
      type,
      title: String(form.get("title")),
      prompt: String(form.get("prompt")),
      identityMode: String(form.get("identityMode")),
      boardStyle,
    };
    const body = type === "brainstorm"
      ? { ...common, entryLimit: Number(form.get("entryLimit")), maxEntryLength: Number(form.get("maxEntryLength")) }
      : {
          ...common,
          selectionMode: String(form.get("selectionMode")),
          options: options.map((text, index) => ({ text, correct: correct.includes(index) })),
        };
    try {
      const created = await api<Activity>("/api/activities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      onCreated(created);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create activity");
    }
  }

  return (
    <section className="composer create-event" aria-labelledby="create-title">
      <div className="section-heading">
        <h1 id="create-title">Create new event</h1>
        <button className="button button-quiet" onClick={onCancel}>Cancel</button>
      </div>
      <form onSubmit={submit} className="activity-form" onInvalid={() => setTab("question")}>
        <div className="config-tabs" role="group" aria-label="Activity configuration"><button type="button" aria-pressed={tab === "question"} onClick={() => setTab("question")}>Question</button><button type="button" aria-pressed={tab === "style"} onClick={() => setTab("style")}>Style</button></div>
        <div hidden={tab !== "question"} className="question-settings">
        <fieldset className="segmented">
          <legend>Activity type</legend>
          <label className={type === "brainstorm" ? "selected" : ""}><input type="radio" name="type" checked={type === "brainstorm"} onChange={() => setType("brainstorm")} /> Brainstorm</label>
          <label className={type === "mcq" ? "selected" : ""}><input type="radio" name="type" checked={type === "mcq"} onChange={() => setType("mcq")} /> Multiple choice</label>
        </fieldset>
        <label>Short title<input name="title" required maxLength={120} placeholder="e.g. What makes feedback useful?" /></label>
        <label>Prompt<textarea name="prompt" required maxLength={500} rows={3} placeholder="Write the question students will see." /></label>
        <div className="form-grid">
          <label>Identity<select name="identityMode" defaultValue="anonymous"><option value="anonymous">Anonymous</option><option value="nickname">Choose a nickname</option></select></label>
          {type === "brainstorm" ? <>
            <label>Ideas per student<input name="entryLimit" type="number" min="1" max="10" defaultValue="3" /></label>
            <label>Character limit<input name="maxEntryLength" type="number" min="1" max="100" defaultValue="60" /></label>
          </> : <label>Selection<select name="selectionMode" defaultValue="single"><option value="single">One option</option><option value="multiple">Several options</option></select></label>}
        </div>
        {type === "mcq" && <div className="option-builder">
          <div className="option-head"><strong>Answer options</strong><span>Tick the correct answer(s); leave all unticked for a poll.</span></div>
          {options.map((option, index) => <div className="option-row" key={index}>
            <input aria-label={`Mark option ${index + 1} correct`} type="checkbox" checked={correct.includes(index)} onChange={(event) => setCorrect(event.target.checked ? [...correct, index] : correct.filter((item) => item !== index))} />
            <input aria-label={`Option ${index + 1}`} value={option} maxLength={160} required onChange={(event) => setOptions(options.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} />
            {options.length > 2 && <button type="button" className="icon-button" aria-label={`Remove option ${index + 1}`} onClick={() => { setOptions(options.filter((_, itemIndex) => itemIndex !== index)); setCorrect(correct.filter((item) => item !== index).map((item) => item > index ? item - 1 : item)); }}>×</button>}
          </div>)}
          {options.length < 8 && <button type="button" className="button button-quiet" onClick={() => setOptions([...options, `Option ${options.length + 1}`])}>+ Add option</button>}
        </div>}
        </div>
        <div hidden={tab !== "style"}><StylePreferences value={boardStyle} onChange={setBoardStyle} /></div>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <button className="button button-primary" type="submit">Save event <span>→</span></button>
      </form>
    </section>
  );
}

function EditActivity({ activity, onSaved, onCancel }: { activity: Activity; onSaved: (activity: Activity) => void; onCancel: () => void }) {
  const [options, setOptions] = useState(
    activity.options?.map((option) => ({ text: option.text, correct: Boolean(option.correct) })) ?? [],
  );
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = activity.type === "brainstorm"
      ? {
          title: String(form.get("title")), prompt: String(form.get("prompt")),
          identityMode: String(form.get("identityMode")), entryLimit: Number(form.get("entryLimit")),
          maxEntryLength: Number(form.get("maxEntryLength")),
        }
      : {
          title: String(form.get("title")), prompt: String(form.get("prompt")),
          identityMode: String(form.get("identityMode")), selectionMode: String(form.get("selectionMode")), options,
        };
    try {
      const saved = await api<Activity>(`/api/activities/${activity.id}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      onSaved({ ...saved, ...(activity.type === "mcq" ? { options: options.map((option, index) => ({ id: activity.options?.[index]?.id ?? `${index}`, ...option })) } : {}) });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save changes");
    }
  }

  return <section className="composer" aria-labelledby="edit-title">
    <div className="section-heading"><div><span className="eyebrow">Edit {activity.type}</span><h1 id="edit-title">Refine the prompt.</h1></div><button className="button button-quiet" onClick={onCancel}>Cancel</button></div>
    <form onSubmit={submit} className="activity-form">
      <label>Short title<input name="title" required maxLength={120} defaultValue={activity.title} /></label>
      <label>Prompt<textarea name="prompt" required maxLength={500} rows={3} defaultValue={activity.prompt} /></label>
      <div className="form-grid">
        <label>Identity<select name="identityMode" defaultValue={activity.identityMode}><option value="anonymous">Anonymous</option><option value="nickname">Choose a nickname</option></select></label>
        {activity.type === "brainstorm" ? <>
          <label>Ideas per student<input name="entryLimit" type="number" min="1" max="10" defaultValue={activity.entryLimit ?? 3} /></label>
          <label>Character limit<input name="maxEntryLength" type="number" min="1" max="100" defaultValue={activity.maxEntryLength ?? 60} /></label>
        </> : <label>Selection<select name="selectionMode" defaultValue={activity.selectionMode ?? "single"}><option value="single">One option</option><option value="multiple">Several options</option></select></label>}
      </div>
      {activity.type === "mcq" && <div className="option-builder"><div className="option-head"><strong>Answer options</strong><span>Tick correct answers; leave all unticked for a poll.</span></div>{options.map((option, index) => <div className="option-row" key={index}>
        <input aria-label={`Mark option ${index + 1} correct`} type="checkbox" checked={option.correct} onChange={(event) => setOptions(options.map((item, itemIndex) => itemIndex === index ? { ...item, correct: event.target.checked } : item))} />
        <input aria-label={`Option ${index + 1}`} value={option.text} required maxLength={160} onChange={(event) => setOptions(options.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item))} />
        {options.length > 2 && <button type="button" className="icon-button" aria-label={`Remove option ${index + 1}`} onClick={() => setOptions(options.filter((_, itemIndex) => itemIndex !== index))}>×</button>}
      </div>)}{options.length < 8 && <button type="button" className="button button-quiet" onClick={() => setOptions([...options, { text: `Option ${options.length + 1}`, correct: false }])}>+ Add option</button>}</div>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <button className="button button-primary">Save changes →</button>
    </form>
  </section>;
}

function ActivityStyle({ activity, onSaved, onCancel }: { activity: Activity; onSaved: (activity: Activity) => void; onCancel: () => void }) {
  const [style, setStyle] = useState(activity.boardStyle ?? defaultBoardStyle);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    setMessage("");
    try {
      const saved = await api<Activity>(`/api/activities/${activity.id}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ boardStyle: style }),
      });
      onSaved({ ...activity, ...saved });
    } catch {
      setMessage("Couldn’t save this style. Please try again.");
    } finally {
      setSaving(false);
    }
  }
  return <section className="composer">
    <div className="section-heading"><div><span className="eyebrow">{activity.title}</span><h1>Whiteboard style</h1></div><button className="button" onClick={onCancel}>Cancel</button></div>
    <StylePreferences value={style} onChange={setStyle} />
    {message && <p role="alert">{message}</p>}
    <button className="button button-primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save style"}</button>
  </section>;
}

function ResultsPanel({ activity, results, refresh }: { activity: Activity; results: Results | null; refresh: () => void }) {
  async function moderate(entryId: string, hidden: boolean) {
    await api(`/api/activities/${activity.id}/responses/${entryId}/moderation`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden }),
    });
    refresh();
  }
  if (!results) return <div className="results-skeleton">Waiting for responses…</div>;
  return <section className="results-panel">
    <div className="metrics">
      <div><strong>{results.joinedCount}</strong><span>joined</span></div>
      <div><strong>{results.respondedCount}</strong><span>responded</span></div>
      <div><strong>{results.rawResponseCount}</strong><span>answers</span></div>
    </div>
    {activity.type === "brainstorm" ? <>
      <div className="word-field" aria-label="Word cloud">
        {(results.frequencies ?? []).map((item, index) => <span key={item.text} style={{ fontSize: `${Math.min(3.6, 1.05 + item.count * .45)}rem`, transform: `rotate(${index % 3 === 1 ? -2 : index % 3 === 2 ? 2 : 0}deg)` }}>{item.text}</span>)}
        {!results.frequencies?.length && <p>No visible ideas yet.</p>}
      </div>
      <div className="response-list"><h3>Incoming ideas</h3>{results.entries?.map((entry) => <div className={entry.hidden ? "response-row is-hidden" : "response-row"} key={entry.id}><span>{entry.text}</span><button className="button button-quiet" onClick={() => moderate(entry.id, !entry.hidden)}>{entry.hidden ? "Unhide" : "Hide"}</button></div>)}</div>
    </> : <div className="bar-list">
      {results.options?.map((option) => <div className="bar-item" key={option.id}><div><span>{option.text}{option.correct ? " ✓" : ""}</span><strong>{option.count} · {option.percentage}%</strong></div><i style={{ width: `${option.percentage}%` }} /></div>)}
      {results.correctCount !== undefined && <p className="score-line"><strong>{results.correctCount}</strong> correct · <strong>{results.incorrectCount}</strong> incorrect</p>}
    </div>}
  </section>;
}

function ActivityNavigation({ items, activities, selectedId, onSelect }: {
  items: LibraryItem[];
  activities: Activity[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const grouped = useMemo(() => groupLibraryItems(items), [items]);
  const byId = new Map(items.map((item) => [item.id, item]));
  const byActivityId = new Map(activities.map((activity) => [activity.id, activity]));
  const selectedPath = new Set<string>();
  let parentId = selectedId ? byId.get(selectedId)?.parentId : null;
  while (parentId && !selectedPath.has(parentId)) {
    selectedPath.add(parentId);
    parentId = byId.get(parentId)?.parentId;
  }

  function renderItems(parent: string | null): ReactNode {
    return (grouped.get(parent) ?? []).map((item) => {
      if (item.kind === "folder") {
        const open = expanded[item.id] ?? selectedPath.has(item.id);
        return <li key={item.id}>
          <button type="button" className="studio-folder" aria-expanded={open} onClick={() => setExpanded((previous) => ({ ...previous, [item.id]: !open }))}>
            <LibraryIcon name="chevron" /><LibraryIcon name="folder" /><span>{item.name}</span>
          </button>
          {open && <ul>{renderItems(item.id)}</ul>}
        </li>;
      }
      const activity = byActivityId.get(item.id);
      if (!activity) return null;
      const active = activity.id === selectedId;
      return <li key={item.id}><button type="button" className={active ? "activity-link active" : "activity-link"}
        aria-current={active ? "true" : undefined} onClick={() => onSelect(activity.id)}>
        <LibraryIcon name="event" />
        <span><strong>{activity.title}</strong><small>{activity.type === "brainstorm" ? "Brainstorm" : "Multiple choice"}</small></span>
        <StatusPill activity={activity} />
      </button></li>;
    });
  }

  return <nav aria-label="Activities"><span className="nav-label">Activities</span><ul className="studio-tree">{renderItems(null)}</ul></nav>;
}

function Studio() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia("(max-width: 800px)").matches);
  const [selectedId, setSelectedId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("activity"));
  const [creating, setCreating] = useState(() => new URLSearchParams(window.location.search).get("new") === "1");
  const [results, setResults] = useState<Results | null>(null);
  const [session, setSession] = useState<LiveSession | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(() => new URLSearchParams(window.location.search).get("present") === "1");
  const [launchError, setLaunchError] = useState("");
  const [sessionRecords, setSessionRecords] = useState<{ activityId: string; entries: SessionRecord[] } | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [resumeRound, setResumeRound] = useState("");
  const [resultRound, setResultRound] = useState("");
  const [editing, setEditing] = useState(() => new URLSearchParams(window.location.search).get("panel") === "edit");
  const [styling, setStyling] = useState(() => new URLSearchParams(window.location.search).get("panel") === "style");
  const [message, setMessage] = useState("");
  const selected = activities.find((activity) => activity.id === selectedId) ?? null;
  const records = sessionRecords?.activityId === selectedId ? sessionRecords?.entries : undefined;

  async function loadActivities() {
    const items = await api<Activity[]>("/api/activities");
    setActivities(items);
    if (!selectedId && items[0]) setSelectedId(items[0].id);
  }
  function loadLibrary() {
    return api<{ items: LibraryItem[] }>("/api/library")
      .then(({ items }) => setLibraryItems(items))
      .catch(() => setMessage("Could not load activity folders."));
  }
  async function loadResults() {
    if (!selectedId) return;
    setResults(await api<Results>(resultsPath(selectedId, resultRound)));
  }
  useEffect(() => {
    loadActivities().catch(() => setMessage("Could not load the local library."));
    void loadLibrary();
    api<LiveSession | undefined>("/api/relay/session").then((live) => {
      if (live) setSession(live);
    }).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!selectedId) return;
    let current = true;
    const activityId = selectedId;
    setHistoryError("");
    api<SessionRecord[]>(`/api/activities/${activityId}/sessions`)
      .then((entries) => { if (current) setSessionRecords({ activityId, entries }); })
      .catch(() => { if (current) setHistoryError("Could not load saved sessions. Reopen this event to try again."); });
    return () => { current = false; };
  }, [selectedId, launchOpen]);
  useEffect(() => {
    setResults(null);
    if (!selectedId) return;
    let current = true;
    const path = resultsPath(selectedId, resultRound);
    const refresh = () => api<Results>(path).then((next) => { if (current) setResults(next); }).catch(() => undefined);
    void refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => { current = false; window.clearInterval(timer); };
  }, [selectedId, resultRound]);

  async function setState(state: Activity["state"]) {
    if (!selected) return;
    const changed = await api<Activity>(`/api/activities/${selected.id}/state`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ state }) });
    setActivities(activities.map((item) => item.id === changed.id ? changed : item));
  }
  function showLaunch() {
    setLaunchError("");
    setResumeRound("");
    setLaunchOpen(true);
  }
  function closeLaunch() {
    setLaunchOpen(false);
    if (selectedId) window.history.replaceState(null, "", "/studio?activity=" + selectedId);
  }
  async function startSession(roundId?: string, newRound = false) {
    if (!selected || sessionBusy || !records) return;
    setSessionBusy(true);
    setLaunchError("");
    try {
      const live = await api<LiveSession | undefined>("/api/relay/session");
      if (live && live.joinToken !== session?.joinToken &&
          (live.activityId !== selected.id || newRound || (roundId && live.roundId !== roundId))) {
        setSession(live);
        setLaunchError("A session is already live. Choose again to switch sessions.");
        return;
      }
      if (selected.state !== "open") await setState("open");
      if (live?.activityId === selected.id && !newRound && (!roundId || live.roundId === roundId)) {
        window.location.assign("/board/" + selected.id);
        return;
      }
      if (live) await stopLiveSession(live);
      const relay = await api<{ publicBaseUrl: string }>("/api/relay/start", {
        method: "POST",
      });
      const started = await api<LiveSession>(`/api/activities/${selected.id}/sessions`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ publicBaseUrl: relay.publicBaseUrl, ...(newRound ? { newRound: true } : { roundId }) }),
      });
      setSession(started);
      window.location.assign("/board/" + selected.id);
    } catch (reason) {
      setLaunchError(reason instanceof Error && reason.message === "relay_unavailable" ? "Public link could not start. Check the internet connection and try again." : "Could not open the live session. Try again.");
    } finally {
      setSessionBusy(false);
    }
  }
  async function stopLiveSession(live: LiveSession) {
    await api(`/api/sessions/${live.joinToken}/stop`, { method: "POST" });
    await api("/api/relay/stop", { method: "POST" });
    setSession(null);
  }
  async function stopSession() {
    if (!session || sessionBusy) return;
    setSessionBusy(true);
    try {
      await stopLiveSession(session);
      setMessage("Live link stopped. Answers are saved.");
    } catch {
      setMessage("Could not stop the live session. Refresh and try again.");
    } finally {
      setSessionBusy(false);
    }
  }
  async function toggleBoard() {
    if (!selected) return;
    const changed = await api<Activity>(`/api/activities/${selected.id}/board`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ visibility: selected.boardVisibility === "hidden" ? "revealed" : "hidden" }) });
    setActivities(activities.map((item) => item.id === changed.id ? changed : item));
  }
  async function duplicate() {
    if (!selected) return;
    const copy = await api<Activity>(`/api/activities/${selected.id}/duplicate`, { method: "POST" });
    setResultRound("");
    setActivities([copy, ...activities]); setSelectedId(copy.id);
    void loadLibrary();
  }
  async function remove() {
    if (!selected) return;
    await api("/api/library/" + selected.id, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "trash" }),
    });
    if (session?.activityId === selected.id) setSession(null);
    setResultRound("");
    const next = activities.filter((item) => item.id !== selected.id); setActivities(next); setSelectedId(next[0]?.id ?? null);
    setLibraryItems((items) => items.filter((item) => item.id !== selected.id));
  }

  return <div className={sidebarOpen ? "studio-shell" : "studio-shell sidebar-closed"}>
    <aside className="sidebar" id="studio-sidebar" hidden={!sidebarOpen}>
      <a className="brand-home" href="/" aria-label="PinBoard home"><Mark /></a>
      <button className="button button-primary button-full" onClick={() => {
        if (!creating) window.history.replaceState(null, "", "/studio?new=1");
        setCreating(true); setEditing(false); setStyling(false);
      }}>+ Create new event</button>
      <ActivityNavigation items={libraryItems} activities={activities} selectedId={creating ? null : selectedId} onSelect={(id) => {
        window.history.replaceState(null, "", "/studio?activity=" + id + "&present=1");
        setCreating(false); setEditing(false); setStyling(false); setSelectedId(id);
        setResultRound("");
        showLaunch();
      }} />
      <div className="local-note"><span className="local-dot" /> Saved on this Mac</div>
    </aside>
    <main className="studio-main">
      <div className="studio-toolbar">
        {!sidebarOpen && <a className="brand-home" href="/" aria-label="PinBoard home"><Mark /></a>}
        <button type="button" className="button studio-sidebar-toggle" aria-controls="studio-sidebar" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}>
          {sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        </button>
      </div>
      {message && <div className="notice" role="status">{message}</div>}
      {creating ? <CreateActivity onCancel={() => {
        window.history.replaceState(null, "", selectedId ? "/studio?activity=" + selectedId : "/studio");
        setCreating(false);
      }} onCreated={async (activity) => {
        const folder = new URLSearchParams(window.location.search).get("folder");
        if (folder) {
          try {
            await api("/api/library/" + activity.id, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "move", parentId: folder }) });
          } catch { setMessage("Event saved in All events. The folder was unavailable."); }
        }
        window.history.replaceState(null, "", "/studio?activity=" + activity.id);
        setActivities([activity, ...activities]); setSelectedId(activity.id); setCreating(false);
        void loadLibrary();
      }} /> : styling && selected ? <ActivityStyle key={selected.id} activity={selected} onCancel={() => setStyling(false)} onSaved={(activity) => { setActivities(activities.map((item) => item.id === activity.id ? activity : item)); setStyling(false); }} /> : editing && selected ? <EditActivity activity={selected} onCancel={() => setEditing(false)} onSaved={(activity) => { setActivities(activities.map((item) => item.id === activity.id ? activity : item)); setEditing(false); }} /> : selected ? <>
        <header className="activity-header"><div><span className="eyebrow">{selected.type === "brainstorm" ? "Brainstorm" : "Multiple choice"} · {selected.identityMode}</span><h1>{selected.title}</h1><p>{selected.prompt}</p></div><StatusPill activity={selected} /></header>
        <div className="control-strip">
          <button className="button button-primary" disabled={sessionBusy} onClick={showLaunch}>Open live session <span>●</span></button>
          {session?.activityId === selected.id && <button className="button" disabled={sessionBusy} onClick={stopSession}>Stop live session</button>}
          <button className="button" onClick={() => setState(selected.state === "open" ? "closed" : "open")}>{selected.state === "open" ? "Close responses" : "Open responses"}</button>
          <button className="button" onClick={toggleBoard}>{selected.boardVisibility === "revealed" ? "Hide board" : "Reveal board"}</button>
          <button className="button" onClick={() => setEditing(true)}>Edit</button>
          <button className="button" onClick={() => setStyling(true)}>Style</button>
          <a className="button" href={`/board/${selected.id}`} target="_blank" rel="noreferrer">Open whiteboard ↗</a>
          <details className="more"><summary className="button">•••</summary><div><button onClick={duplicate}>Duplicate</button><button className="danger" onClick={remove}>Move to bin</button></div></details>
        </div>
        {session?.activityId === selected.id && <section className="join-card"><div><span className="eyebrow">Students join here</span><h2>Scan. Think. Send.</h2><a href={session.joinUrl}>{session.joinUrl}</a><p>Temporary public link. It stops when you stop the session or quit PinBoard.</p></div><img src={session.qrDataUrl} alt={`QR code for ${session.joinUrl}`} /></section>}
        {records && records.length > 1 && <label className="session-results">Session results
          <select value={resultRound} onChange={(event) => setResultRound(event.target.value)}>
            <option value="">Latest session</option>
            {records.slice(1).map((record) => <option key={record.id} value={record.id}>{sessionDate(record)}</option>)}
          </select>
        </label>}
        <ResultsPanel activity={selected} results={results} refresh={loadResults} />
      </> : <EmptyStudio onCreate={() => setCreating(true)} />}
    </main>
    {launchOpen && selected && <dialog className="library-dialog session-dialog" aria-labelledby="session-title"
      ref={(element) => { if (element && !element.open) element.showModal(); }}
      onCancel={(event) => { event.preventDefault(); if (!sessionBusy) closeLaunch(); }}>
      <h2 id="session-title">Open live session</h2>
      <p>{selected.title}</p>
      {records?.length ? <>
        <p>Resume with saved answers, or start a new session with an empty board. Earlier answers stay saved.</p>
        {records.length > 1 && <label>Session to resume
          <select value={resumeRound || records[0].id} onChange={(event) => setResumeRound(event.target.value)}>
            {records.map((record) => <option key={record.id} value={record.id}>{sessionDate(record)}</option>)}
          </select>
        </label>}
      </> : !historyError && <p>{records ? "Open the whiteboard and get a QR code for students to join." : "Checking for saved sessions…"}</p>}
      {records && session && (session.activityId !== selected.id || records.length > 0) &&
        <p>{session.activityId === selected.id ? "Starting a new session or switching records replaces the active QR code." : "Opening this event closes the currently live QR code."}</p>}
      {(historyError || launchError) && <p role="alert">{historyError || launchError}</p>}
      <div className="session-actions">
        <button className="button button-quiet" disabled={sessionBusy} onClick={closeLaunch}>View event</button>
        {records?.length ? <>
          <button className="button" disabled={sessionBusy} onClick={() => void startSession(undefined, true)}>New session</button>
          <button className="button button-primary" disabled={sessionBusy} onClick={() => void startSession(resumeRound || records[0].id)}>{sessionBusy ? "Opening…" : "Resume session"}</button>
        </> : <button className="button button-primary" disabled={sessionBusy || !records} onClick={() => void startSession()}>{sessionBusy ? "Opening…" : "Start live session"}</button>}
      </div>
    </dialog>}
  </div>;
}

function Participant() {
  const joinToken = hostedParticipant?.[2] ?? window.location.pathname.split("/").filter(Boolean)[1] ?? "";
  const storageKey = `sharedboard:${joinToken}`;
  const [activity, setActivity] = useState<Activity | null>(null);
  const [capability, setCapability] = useState(() => localStorage.getItem(storageKey));
  const [own, setOwn] = useState<{ brainstormEntries?: Array<{ id: string; text: string }>; mcqSelection?: string[] }>({});
  const [nickname, setNickname] = useState("");
  const [text, setText] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [status, setStatus] = useState("Connecting…");
  const [sending, setSending] = useState(false);

  useEffect(() => { api<{ activity: Activity }>(`/api/sessions/${joinToken}`).then(({ activity }) => { setActivity(activity); setStatus(capability ? "Restoring your answers…" : "Ready to join"); }).catch(() => setStatus("This session is unavailable.")); }, [joinToken]);
  useEffect(() => {
    if (!capability) return;
    api<typeof own>(`/api/sessions/${joinToken}/me`, { headers: { authorization: `Bearer ${capability}` } })
      .then((value) => { setOwn(value); setSelection(value.mcqSelection ?? []); setStatus("Connected"); })
      .catch((error) => {
        if (error instanceof Error && error.message === "invalid_capability") {
          localStorage.removeItem(storageKey);
          setCapability(null);
          setStatus("Join again to continue.");
        } else {
          setStatus("Couldn’t load your answers. Check your connection and reload.");
        }
      });
  }, [capability, joinToken, storageKey]);
  useEffect(() => {
    if (!capability) return;
    const timer = window.setInterval(() => {
      api<{ activity: Activity }>(`/api/sessions/${joinToken}`, { headers: { authorization: `Bearer ${capability}` } })
        .then((result) => setActivity(result.activity))
        .catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [capability, joinToken]);

  async function submit(action: () => Promise<void>) {
    if (sending) return;
    setSending(true);
    try {
      await action();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (reason === "activity_not_open") setStatus("Responses are closed.");
      else if (reason === "entry_limit_reached") setStatus("You’ve reached the limit for this activity.");
      else setStatus("Couldn’t confirm your request. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  async function join(event: FormEvent) {
    event.preventDefault();
    await submit(async () => {
      const joined = await api<{ capability: string; activity: Activity }>(`/api/sessions/${joinToken}/join`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(activity?.identityMode === "nickname" ? { nickname } : {}) });
      localStorage.setItem(storageKey, joined.capability); setCapability(joined.capability); setActivity(joined.activity); setStatus("Connected");
    });
  }
  async function addIdea(event: FormEvent) {
    event.preventDefault(); if (!capability) return;
    await submit(async () => {
      const entry = await api<{ id: string; text: string }>(`/api/sessions/${joinToken}/brainstorm`, { method: "POST", headers: { authorization: `Bearer ${capability}`, "content-type": "application/json" }, body: JSON.stringify({ text }) });
      setOwn({ brainstormEntries: [...(own.brainstormEntries ?? []), entry] }); setText(""); setStatus("Idea sent");
    });
  }
  async function sendMcq(event: FormEvent) {
    event.preventDefault(); if (!capability) return;
    await submit(async () => {
      await api(`/api/sessions/${joinToken}/mcq`, { method: "PUT", headers: { authorization: `Bearer ${capability}`, "content-type": "application/json" }, body: JSON.stringify({ optionIds: selection }) });
      setOwn({ mcqSelection: selection }); setStatus("Answer saved — you can change it while responses are open.");
    });
  }
  function toggle(optionId: string) {
    if (activity?.selectionMode === "single") setSelection([optionId]);
    else setSelection(selection.includes(optionId) ? selection.filter((id) => id !== optionId) : [...selection, optionId]);
  }

  return <main className="participant-shell">
    <Mark />
    <div className="participant-card">
      <span className="eyebrow">Live activity</span>
      <h1>{activity?.title ?? "PinBoard"}</h1>
      <p className="prompt">{activity?.prompt ?? status}</p>
      <p className="participant-status" role="status" aria-live="polite"><span />{activity?.state === "closed" ? "Responses are closed." : status}</p>
      {!capability && activity && <form onSubmit={join} className="join-form">{activity.identityMode === "nickname" && <label>Your nickname<input autoFocus value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={40} required placeholder="Choose a name for this activity" /></label>}<button disabled={sending || activity.state !== "open"} className="button button-primary button-full">Join activity →</button><small>{activity.identityMode === "anonymous" ? "No name will be requested or stored." : "Your nickname is saved locally with your responses."}</small></form>}
      {capability && activity?.type === "brainstorm" && <>
        <form onSubmit={addIdea} className="idea-form"><label htmlFor="idea">Add a word or short phrase</label><div><input id="idea" autoFocus value={text} onChange={(event) => setText(event.target.value)} maxLength={activity.maxEntryLength ?? 100} required placeholder="Type your idea…" /><button disabled={sending || activity.state !== "open"} className="button button-primary">Send</button></div><small>{own.brainstormEntries?.length ?? 0} of {activity.entryLimit} sent</small></form>
        <section className="own-answers"><span className="eyebrow">Your ideas</span>{own.brainstormEntries?.map((entry) => <div key={entry.id}>{entry.text}<span>✓</span></div>)}{!own.brainstormEntries?.length && <p>Your submitted ideas will stay visible here.</p>}</section>
      </>}
      {capability && activity?.type === "mcq" && <form onSubmit={sendMcq} className="mcq-form"><fieldset disabled={activity.state !== "open"}><legend>Choose {activity.selectionMode === "multiple" ? "one or more" : "one"}</legend>{activity.options?.map((option) => <label className={selection.includes(option.id) ? "chosen" : ""} key={option.id}><input type={activity.selectionMode === "multiple" ? "checkbox" : "radio"} name="answer" checked={selection.includes(option.id)} onChange={() => toggle(option.id)} /><span>{option.text}</span></label>)}</fieldset><button disabled={!selection.length || sending || activity.state !== "open"} className="button button-primary button-full">Save answer</button></form>}
    </div>
  </main>;
}

function Board({ activityId }: { activityId: string }) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [session, setSession] = useState<LiveSession | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const [activities, nextResults, live] = await Promise.all([
          api<Activity[]>("/api/activities"),
          api<Results>(`/api/activities/${activityId}/results`),
          api<LiveSession | undefined>("/api/relay/session"),
        ]);
        if (cancelled) return;
        setActivity(activities.find((item) => item.id === activityId) ?? null);
        setResults(nextResults);
        setSession(live?.activityId === activityId ? live : null);
        setError("");
      } catch {
        if (!cancelled) setError("Connection lost. Reconnecting to the teacher’s Mac…");
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [activityId]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setError("Full screen is unavailable in this browser.");
    }
  }
  async function toggleAnswers(activity: Activity) {
    try {
      const updated = await api<Activity>(`/api/activities/${activity.id}/board`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ visibility: activity.boardVisibility === "hidden" ? "revealed" : "hidden" }),
      });
      setActivity(updated);
    } catch {
      setError("Could not change answer visibility.");
    }
  }
  if (!activity) return <main className="board-shell"><Mark /><p role="status">{error || "Loading whiteboard…"}</p><a href="/studio">Teacher Studio</a></main>;
  const hidden = activity.boardVisibility === "hidden";
  const empty = activity.type === "brainstorm" ? !results?.frequencies?.length : !results?.rawResponseCount;
  return <main className="board-shell" style={boardVariables(activity.boardStyle ?? defaultBoardStyle)}>
    <header className="board-top">
      <p className="board-join">{session ? "Scan to join this activity" : "Start a live session in Teacher Studio to let students join."}</p>
      {session && <button className="board-corner-qr" onClick={() => setShowQr(!showQr)} aria-expanded={showQr} aria-label={showQr ? "Close enlarged QR code" : "Enlarge join QR code"}>
        <img width="144" height="144" src={session.qrDataUrl} alt="" />
      </button>}
    </header>
    <h1>{activity.prompt}</h1>
    <section className="board-stage" aria-label="Class responses">
      {hidden ? <div className="board-empty"><strong>Keep thinking.</strong><p>The teacher will reveal the answers when everyone is ready.</p></div> :
        empty ? <div className="board-empty"><p>No answers yet. They’ll appear here as they’re submitted.</p></div> :
        activity.type === "brainstorm" ? <div className="board-cloud">{results?.frequencies?.map((item) => <span key={item.text} style={{ fontSize: `${Math.min(7, 2 + item.count * .85)}rem` }}>{item.text}<sup>{item.count > 1 ? item.count : ""}</sup></span>)}</div> :
          <div className="board-bars">{results?.options?.map((option) => <div key={option.id}><span>{option.text}</span><i><b style={{ width: `${option.percentage}%` }} /></i><strong>{option.percentage}%</strong></div>)}</div>}
    </section>
    {session && showQr && <aside className="board-qr" aria-label="Join this activity"><button aria-label="Close QR code" onClick={() => setShowQr(false)}>×</button><img src={session.qrDataUrl} alt="Scan to join this PinBoard activity" /><p>Scan with your phone</p><a href={session.joinUrl} target="_blank" rel="noreferrer">Open student page ↗</a></aside>}
    <footer className="board-footer"><a className="brand-home board-brand" href="/"><Mark /></a><span role="status">{error}</span><div><span className="board-count" aria-label={`${results?.joinedCount ?? 0} students joined`}><b>{results?.joinedCount ?? 0}</b> students</span><a href={`/studio?activity=${activity.id}`}>Teacher Studio</a><button onClick={() => void toggleAnswers(activity)}>{hidden ? "Reveal answers" : "Hide answers"}</button><button onClick={fullscreen}>Full screen</button></div></footer>
  </main>;
}

const boardMatch = window.location.pathname.match(/^\/board\/([^/]+)/);
const isParticipant = hostedParticipant || window.location.port === "4311" || window.location.pathname.startsWith("/join/");
createRoot(document.getElementById("root")!).render(boardMatch ? <Board activityId={boardMatch[1]} /> : isParticipant ? <Participant /> : window.location.pathname === "/" ? <EventLibrary brand={<Mark />} request={api} /> : window.location.pathname === "/students" ? <Welcome /> : <Studio />);
