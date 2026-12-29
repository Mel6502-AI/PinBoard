import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, ExternalLink, FlaskConical, X } from "lucide-react";
import logo from "./brand/pinboard-logo.svg?inline";
import { useResource, type LiveSession } from "./api";

export function Mark() {
  return <img className="mark" src={logo} alt="PinBoard" />;
}

export function Header({ children, back }: { children?: ReactNode; back?: string }) {
  const mode = useResource<{ practice: boolean; desktop: boolean }>("/api/studio");
  return <header className="masthead">
    <div className="wrap">
      <a className="brand" href="/" aria-label="PinBoard home"><Mark /></a>
      {back ? <a className="back-link" href={back}><ArrowLeft />{back === "/" ? "Library" : "Activity"}</a> :
        <span className="app-name">Teacher Studio</span>}
      <div className="head-actions">
        {mode.data?.desktop && !mode.data.practice && !back &&
          <a className="button subtle" href="/practice" target="_blank" rel="noreferrer" title="Open a separate library on this computer"><FlaskConical />Practice</a>}
        {mode.data?.practice && <span className="practice" title="Student links only work on this computer"><FlaskConical />Practice</span>}
        {children}
      </div>
    </div>
  </header>;
}

type DialogProps = { title: string; children: ReactNode; close: () => void; busy?: boolean; className?: string };
export function Dialog({ title, children, close, busy, className = "" }: DialogProps) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-focus]")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={className} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    onClick={event => { if (event.target === ref.current && !busy) close(); }}>
    <div className="dialog-inner">
      <div className="spread"><h2 id={id}>{title}</h2>
        <button className="icon-button" disabled={busy} aria-label="Close" type="button" onClick={close}><X /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function ErrorBox({ children, retry }: { children: ReactNode; retry?: () => void }) {
  return <div className="error-box" role="alert">{children}
    {retry && <button className="text-button" onClick={retry} type="button">Try again</button>}
  </div>;
}

export function Waiting({ error, retry }: { error: string; retry: () => void }) {
  return <><Header back="/" /><main className="wrap waiting">
    {error ? <ErrorBox retry={retry}>
      {["event_in_bin", "activity_not_found"].includes(error) ? "This activity is unavailable. Check the archive or bin in your library." :
        "Couldn’t reach Teacher Studio. Check that PinBoard is running."}
    </ErrorBox> : <p role="status">Loading activity…</p>}
  </main></>;
}

export function isPractice(session: LiveSession) {
  return new URL(session.joinUrl).hostname === "127.0.0.1";
}

export function ShareLink({ session }: { session: LiveSession }) {
  const [status, setStatus] = useState<"ready" | "copied" | "manual">("ready");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("ready"), 2200);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try { await navigator.clipboard.writeText(session.joinUrl); setStatus("copied"); }
    catch { setStatus("manual"); }
  }
  return <div className="share">
    {isPractice(session) ? <a className="button secondary" target="_blank" rel="noreferrer" href={session.joinUrl}>Open student view <ExternalLink /></a> :
      <button className="button secondary" onClick={copy} type="button" aria-live="polite">
        {status === "copied" ? <><Check />Link copied</> : <><Copy />Copy student link</>}
      </button>}
    {status === "manual" && <label>Copy this link<input readOnly value={session.joinUrl} onFocus={e => e.target.select()} autoFocus /></label>}
  </div>;
}

export function JoinDialog({ session, close }: { session: LiveSession; close: () => void }) {
  const practice = isPractice(session);
  return <Dialog title={practice ? "Try the student view" : "Scan to join"} close={close} className="join-dialog">
    {practice ? <p>Practice links only work on this computer.</p> :
      <img src={session.qrDataUrl} alt="QR code for students to join this activity" />}
    {!practice && <p className="hint">Scan once, join and keep the tab open for the next question.</p>}
    <ShareLink session={session} />
  </Dialog>;
}
