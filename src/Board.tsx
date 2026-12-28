import { useEffect, useState } from "react";
import { Eye, EyeOff, Maximize, Minimize, UsersRound } from "lucide-react";
import { choiceLabel, send, studioPath, useResource, type Activity, type LiveSession, type Results } from "./api";
import { boardVariables } from "./board-style";
import { Bars, Cloud } from "./Results";
import { ErrorBox, isPractice, JoinDialog, Mark, ShareLink, Waiting } from "./ui";

type Snapshot = { activity: Activity; results: Results; session?: LiveSession };

export function Board({ id }: { id: string }) {
  const path = "/api/activities/" + id;
  const snapshot = useResource<Snapshot>(path + "/results?board=1", 1300);
  const [zoom, setZoom] = useState(false);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const change = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { setError("Use your browser’s full screen control."); }
  }

  if (!snapshot.data || ["activity_not_found", "event_in_bin"].includes(snapshot.error)) {
    return <Waiting error={snapshot.error} retry={snapshot.refresh} />;
  }
  const { activity, results, session } = snapshot.data;
  const hidden = activity.boardVisibility === "hidden";
  const paused = activity.state !== "open";
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await send(path + "/board", { visibility: hidden ? "revealed" : "hidden" }, "PATCH");
      snapshot.refresh();
    } catch { setError("Couldn’t change answer visibility."); }
    finally { setBusy(false); }
  }

  return <main className="board" style={boardVariables(activity.boardStyle)}>
    <header className="board-header">
      <div>
        <div className="inline"><span className={"status " + (session && !paused && !snapshot.error ? "live" : "")}>
          {snapshot.error ? "Reconnecting" : !session ? "Preview" : paused ? "Paused" : "Live"}
        </span><span>{activity.type === "brainstorm" ? "Brainstorm" : activity.selectionMode === "single" ? "Choose one answer" : "Choose all that apply"}</span></div>
        <h1>{activity.prompt}</h1>
      </div>
      {session && !snapshot.error && (isPractice(session) ? <ShareLink session={session} /> :
        <button className="board-qr" onClick={() => setZoom(true)} aria-label="Enlarge QR code">
          <img src={session.qrDataUrl} alt="" />Scan to join
        </button>)}
    </header>
    <section className="stage" aria-label="Class responses">
      {snapshot.error ? <ErrorBox retry={snapshot.refresh}>Connection lost. Trying to reconnect…</ErrorBox> :
        activity.type === "mcq" && (hidden || !results.rawResponseCount) ?
          <ol className="board-options">{activity.options?.map((item, i) => <li key={item.id}>
            <span className="letter">{choiceLabel(i)}</span><span>{item.text}</span>
          </li>)}</ol> :
        hidden || !results.frequencies?.length && activity.type === "brainstorm" ?
          <div className="board-placeholder">
            {hidden && <EyeOff />}
            <p>{hidden ? "Answers are hidden" : "Waiting for answers"}</p>
            {!session && <a className="text-button" href={studioPath(id)}>Start a session in Teacher Studio</a>}
          </div> :
        activity.type === "brainstorm" ? <Cloud items={results.frequencies ?? []} /> : <Bars results={results} />}
    </section>
    {zoom && session && !snapshot.error && <JoinDialog session={session} close={() => setZoom(false)} />}
    <footer className="board-footer">
      <a href="/" className="brand"><Mark /></a>
      <span className="inline"><UsersRound />{results.respondedCount} of {results.joinedCount} responded</span>
      {error && <p role="alert">{error}</p>}
      <div className="inline">
        <a className="button subtle" href={studioPath(id)}>Teacher Studio</a>
        <button className="button primary" onClick={toggle} disabled={busy || !!snapshot.error}>
          {hidden ? <><Eye />Reveal answers</> : <><EyeOff />Hide answers</>}
        </button>
        {document.fullscreenEnabled && <button className="icon-button" onClick={fullscreen} aria-label={full ? "Exit full screen" : "Full screen"}>
          {full ? <Minimize /> : <Maximize />}
        </button>}
      </div>
    </footer>
  </main>;
}
