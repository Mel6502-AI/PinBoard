import { useEffect, useState, type ReactNode } from "react";
import {
  ChevronDown, Copy, Ellipsis, Eye, EyeOff, Folder, Lightbulb, ListChecks, MonitorPlay, Palette,
  Pause, Pencil, Play, Plus, QrCode, Radio, Square, Trash2,
} from "lucide-react";
import {
  activityType, api, InternetLinkLimit, resultsPath, send, sessionDate, studioPath, useResource,
  type Activity, type LiveSession, type Results, type SessionRecord,
} from "./api";
import { Dialog, ErrorBox, Header, isPractice, JoinDialog, ShareLink, Waiting } from "./ui";
import { Editor } from "./Editor";
import { EventLibrary, groupLibraryItems, type LibraryItem } from "./EventLibrary";
import { ResultsPanel } from "./Results";

function Switcher({ id, close }: { id: string; close: () => void }) {
  const library = useResource<{ items: LibraryItem[] }>("/api/library");
  const grouped = groupLibraryItems(library.data?.items ?? []);
  function tree(parent: string | null): ReactNode {
    return (grouped.get(parent) ?? []).map(item => item.kind === "folder" ?
      <details key={item.id}><summary><Folder />{item.name}<ChevronDown /></summary><div className="actions">{tree(item.id)}</div></details> :
      <a key={item.id} aria-current={item.id === id ? "page" : undefined} href={studioPath(item.id)}>
        {item.type === "mcq" ? <ListChecks /> : <Lightbulb />}{item.name}
      </a>);
  }
  return <Dialog title="Switch activity" close={close}>
    {library.error && <ErrorBox retry={library.refresh}>Couldn’t load your library.</ErrorBox>}
    <div className="actions">
      <a href="/studio?new=1"><Plus />New activity</a>
      {tree(null)}
    </div>
  </Dialog>;
}

export function Studio() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("activity");
  const panel = params.get("panel");
  const activity = useResource<Activity>(id ? "/api/activities/" + id : null);
  if (params.get("new") === "1") return <Editor />;
  if (!id) return <EventLibrary />;
  if (!activity.data) return <Waiting error={activity.error} retry={activity.refresh} />;
  if (panel === "edit" || panel === "style") return <Editor activity={activity.data} />;
  return <ControlRoom initial={activity.data} present={params.get("present") === "1"} />;
}

type Overlay = "switch" | "share" | "launch" | "stop" | "menu" | "trash" | null;

function ControlRoom({ initial, present }: { initial: Activity; present: boolean }) {
  const id = initial.id;
  const path = "/api/activities/" + id;
  const self = studioPath(id);
  const current = useResource<Activity>(path, 3000);
  const activity = current.data ?? initial;
  const mode = useResource<{ practice: boolean; networks: string[] }>("/api/studio");
  const [selectedNetwork, setSelectedNetwork] = useState<string>();
  const networks = mode.data?.networks ?? [];
  const session = useResource<LiveSession>("/api/relay/session", 2500);
  const history = useResource<SessionRecord[]>(path + "/sessions", 12000);
  const records = history.data ?? [];
  const [round, setRound] = useState("");
  const [resume, setResume] = useState("");
  const [overlay, setOverlay] = useState<Overlay>(present ? "launch" : null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingLink, setCheckingLink] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const live = session.data;
  const here = live?.activityId === id ? live : undefined;
  const results = useResource<Results>(resultsPath(id, round), here && !round ? 1200 : 5000);
  const hidden = activity.boardVisibility === "hidden";
  const open = activity.state === "open";
  const practice = mode.data?.practice;
  const liveNetwork = !practice && live?.joinUrl.startsWith("http:") ? new URL(live.joinUrl).hostname : "";
  const network = selectedNetwork ?? (networks.includes(liveNetwork) ? liveNetwork : "");
  const keepConnection = Boolean(live && network === liveNetwork);
  const waiting = secondsLeft > 0 && !network && !keepConnection;
  const waitLabel = `Try again in ${secondsLeft}s`;
  const board = "/board/" + id;
  const ready = history.loaded && session.loaded && !!mode.data && !history.error && !session.error;

  useEffect(() => {
    if (present) window.history.replaceState(null, "", self);
  }, [present, self]);

  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (!left) setRetryAt(0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  function show(next: Overlay) {
    setOverlay(next);
    setError("");
    setResume("");
    setSelectedNetwork(undefined);
  }
  const close = () => show(null);

  function refresh() {
    mode.refresh();
    current.refresh();
    history.refresh();
    session.refresh();
    results.refresh();
  }

  async function run(action: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); close(); }
    catch (reason) {
      if (reason instanceof InternetLinkLimit) {
        setSecondsLeft(reason.seconds);
        setRetryAt(Date.now() + reason.seconds * 1000);
        return;
      }
      const code = reason instanceof Error ? reason.message : "";
      setError(code === "network_unavailable" ? "This connection changed. Refresh PinBoard to check the available networks." :
        code === "relay_check_failed" ? "Couldn’t verify the student link. The activity hasn’t changed. Check your connection and try switching again." :
        code === "relay_unavailable" ? (network ? "The local link couldn’t start. Check your Wi-Fi and try again." :
        "Couldn’t reach the student page. Check your internet connection" + (networks.length ? " or try Same Wi-Fi." : " and try again.")) :
        code === "live_session_already_open" ? "The live session changed in another window. Check the current activity and try again." : fallback);
    } finally { setBusy(false); refresh(); }
  }

  async function stop(target: LiveSession) {
    await send("/api/relay/stop", { joinToken: target.joinToken });
  }

  async function startRound(active?: LiveSession, roundId?: string) {
    const round = roundId ? { roundId } : { newRound: true };
    if (active && keepConnection) {
      setCheckingLink(true);
      try {
        await send(path + "/sessions", {
          publicBaseUrl: new URL(active.joinUrl).origin, replaceJoinToken: active.joinToken, ...round,
        });
        return;
      } catch (reason) {
        // If the previous tunnel process exited, establish a new verified link.
        // Other failures leave the original class alone.
        if (!(reason instanceof Error) || reason.message !== "relay_not_ready") throw reason;
      } finally { setCheckingLink(false); }
    }
    if (active) await stop(active);
    setCheckingLink(!network && !practice);
    const { publicBaseUrl } = await send<{ publicBaseUrl: string }>("/api/relay/start", network ? { network } : {})
      .finally(() => setCheckingLink(false));
    if (!open) await send(path + "/state", { state: "open" }, "PATCH");
    await send(path + "/sessions", { publicBaseUrl, ...round });
  }

  function launch(roundId?: string) {
    if (!ready) return;
    void run(async () => {
      const active = await api<LiveSession | undefined>("/api/relay/session");
      if (active?.joinToken !== live?.joinToken) throw new Error("live_session_already_open");
      await startRound(active, roundId);
      setRound("");
      if (present) window.location.assign(board);
    }, "Couldn’t start the session. Check that PinBoard is running and try again.");
  }

  function start() {
    if (!records.length && !live && ready && !networks.length) launch();
    else show("launch");
  }

  if (current.error === "event_in_bin" || current.error === "activity_not_found") {
    return <Waiting error={current.error} retry={current.refresh} />;
  }

  const errorBox = error && <ErrorBox>{error}</ErrorBox>;
  const linkStatus = waiting ? <p className="hint" role="status">Cloudflare is limiting new Internet links.{networks.length > 0 && " You can still use Same Wi-Fi."}</p>
    : checkingLink && <p className="hint" role="status">{keepConnection ? "Checking the current connection…" :
      "Checking the student link. PinBoard will retry automatically for up to two minutes."}</p>;
  const reveal = <button className="button secondary" disabled={busy}
    onClick={() => void run(() => send(path + "/board", { visibility: hidden ? "revealed" : "hidden" }, "PATCH"), "Couldn’t change board visibility.")}>
    {hidden ? <><Eye />Reveal answers</> : <><EyeOff />Hide answers</>}
  </button>;

  return <>
    <Header back="/"><button className="button subtle switch" aria-label="Switch activity" onClick={() => show("switch")}>Switch<span> activity</span><ChevronDown /></button></Header>
    <main className="wrap studio">
      <div className="spread studio-title">
        <div className="inline">
          <span className={"type-icon " + activity.type}>{activity.type === "mcq" ? <ListChecks /> : <Lightbulb />}</span>
          <span className="label">{activityType(activity.type)}</span>
          <span className="muted">·</span><span className="muted">{activity.identityMode === "anonymous" ? "Anonymous" : "Nickname"}</span>
        </div>
        <div className="inline">
          <a className="button subtle" href={self + "&panel=edit"}><Pencil />Edit</a>
          <button className="icon-button" aria-label="Activity options" onClick={() => show("menu")}><Ellipsis /></button>
        </div>
      </div>
      {activity.title !== activity.prompt && <p className="activity-title">{activity.title}</p>}
      <h1>{activity.prompt}</h1>
      {!overlay && errorBox}
      {(history.error || session.error || current.error || results.error || mode.error) &&
        <ErrorBox retry={refresh}>Can’t refresh the activity. The information shown may be out of date.</ErrorBox>}
      <div className="studio-grid">
        <aside className="control-panel">
          {here ? <>
            <div className="spread"><span className={"status " + (open ? "live" : "")}>{open ? "Live" : "Paused"}</span>
              <button className="button subtle danger-text" disabled={busy} onClick={() => show("stop")}><Square />End session</button>
            </div>
            <div className="join-tools">
            {!isPractice(here) && <button className="qr" type="button" aria-label="Enlarge QR code" onClick={() => show("share")}>
              <img src={here.qrDataUrl} alt="Scan to join" /><span><QrCode /> Enlarge QR</span>
            </button>}
            {isPractice(here) && <p className="hint">Practice on this computer in a separate student tab.</p>}
            {!isPractice(here) && here.joinUrl.startsWith("http:") && <p className="hint">Join on the same Wi-Fi.</p>}
            <ShareLink key={here.joinToken} session={here} />
            </div>
            <button className="button secondary" disabled={busy} onClick={() => void run(
              () => send(path + "/state", { state: open ? "closed" : "open" }, "PATCH"), "Couldn’t update responses.")}>
              {open ? <><Pause />Pause responses</> : <><Play />Reopen responses</>}
            </button>
          </> : <>
            <h2>{practice ? "Rehearse a lesson" : "Invite students"}</h2>
            {(!overlay && linkStatus) || <p className="hint">{live && keepConnection ? "Start this question to show it on joined screens." :
              practice ? "Try the student view on this computer. Practice uses a separate library." :
              "Start a session to get a student link and QR code. Answers stay hidden until you reveal them."}</p>}
            <button className="button primary" disabled={busy || !ready || (waiting && !networks.length)} onClick={start}>
              <Radio />{busy ? "Starting…" : waiting && !networks.length ? waitLabel : practice ? "Start practice" : "Start live session"}
            </button>
          </>}
          <div className="panel-board">
            <div className="spread"><h2>Class board</h2><span className="hint">{hidden ? "Hidden" : "Revealed"}</span></div>
            <a className={"button " + (here ? "primary" : "secondary")} href={board} target="_blank" rel="noreferrer"><MonitorPlay />Open board</a>
            {reveal}
          </div>
        </aside>
        <section className="results">
          <div className="spread results-title"><h2>Responses</h2>
            {records.length > 1 && <select aria-label="Session results" value={round} onChange={event => setRound(event.target.value)}>
              <option value="">{here ? "Live session" : "Latest session"}</option>
              {records.slice(1).map(record => <option key={record.id} value={record.id}>{sessionDate(record)}</option>)}
            </select>}
          </div>
          {round && <p className="library-note">Viewing a saved session. The class board shows the latest session.</p>}
          {results.data ? <ResultsPanel activity={activity} results={results.data} refresh={results.refresh} /> : <p role="status">Loading responses…</p>}
        </section>
      </div>
    </main>
    {overlay === "switch" && <Switcher id={id} close={close} />}
    {overlay === "share" && here && <JoinDialog session={here} close={close} />}
    {overlay === "menu" && <Dialog title="Activity options" close={close} busy={busy}>
      <div className="actions">
        <a href={self + "&panel=style"}><Palette />Board style</a>
        <button disabled={busy} onClick={() => void run(async () => {
          const copy = await api<Activity>(path + "/duplicate", { method: "POST" });
          window.location.assign(studioPath(copy.id) + "&panel=edit");
        }, "Couldn’t duplicate the activity.")}><Copy />Duplicate</button>
        {here && <button disabled={busy} onClick={() => show("launch")}><Radio />Switch session</button>}
        <button className="danger-text" disabled={busy} onClick={() => show("trash")}><Trash2 />Move to bin</button>
      </div>{errorBox}
    </Dialog>}
    {overlay === "launch" && <Dialog title={activity.title} close={close} busy={busy}>
      <div className="stack launch">
        {here && <a href={board} className="button primary"><MonitorPlay />Open live board</a>}
        {live && ready && <p>{keepConnection ? practice ? "The open student view will follow automatically." :
          "Joined students will see this question automatically. Only new arrivals need the new QR code." :
          "Changing the connection ends the current link. Everyone will need to scan the new QR code."}</p>}
        {history.error || session.error || mode.error ? <ErrorBox retry={refresh}>Couldn’t check your sessions.</ErrorBox> :
          !ready ? <p role="status">Checking sessions…</p> : <>
            {records.length > 0 && <p>Start with an empty board or continue a saved session. Earlier answers stay in your library.</p>}
            {networks.length > 0 && <div className="connection">
              <label>Student connection
                <select disabled={busy} value={network} onChange={event => { setSelectedNetwork(event.target.value); setError(""); }}>
                  <option value="">Internet · Cloudflare</option>
                  {networks.map(address => <option key={address} value={address}>Same Wi-Fi · {address}</option>)}
                </select>
              </label>
              {!checkingLink && <p className="hint">{network
                ? "Only use a trusted network. Everyone needs the same Wi-Fi. Local answers travel unencrypted."
                : "Students can join from any network. Answers travel through a temporary Cloudflare link."}</p>}
            </div>}
            {linkStatus}
            <button className={"button " + (here ? "secondary" : "primary")} disabled={busy || waiting} onClick={() => launch()}>
              <Radio />{busy ? "Starting…" : waiting ? waitLabel : records.length ? "Start new session" : practice ? "Start practice" : "Start live session"}
            </button>
            {records.some(record => record.id !== here?.roundId) && <div className="resume">
              <label>Saved session<select value={resume} onChange={e => setResume(e.target.value)}>
                <option value="">Choose a session</option>
                {records.filter(record => record.id !== here?.roundId).map(record => <option key={record.id} value={record.id}>{sessionDate(record)}</option>)}
              </select></label>
              <button className="button secondary" disabled={busy || waiting || !resume} onClick={() => launch(resume)}>Resume session</button>
            </div>}
          </>}
        {errorBox}
      </div>
    </Dialog>}
    {(overlay === "stop" || overlay === "trash") && <Dialog title={overlay === "stop" ? "End this session?" : "Move activity to bin?"} close={close} busy={busy}>
      <p>{here && "The student link will stop working. "}{overlay === "stop" ? "Your answers will stay in the library." :
        "You can restore this activity and its answers for one month."}</p>
      {errorBox}
      <div className="form-buttons">
        <button className="button subtle" disabled={busy} onClick={close}>Cancel</button>
        <button className="button danger" disabled={busy} onClick={() => void run(async () => {
          if (overlay === "stop") {
            if (here) await stop(here);
          } else {
            await send("/api/library/" + id, { action: "trash" }, "PATCH");
            window.location.assign("/");
          }
        }, "Couldn’t complete that action. Please try again.")}>{overlay === "stop" ? "End session" : "Move to bin"}</button>
      </div>
    </Dialog>}
  </>;
}
