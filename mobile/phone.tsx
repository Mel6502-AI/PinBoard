import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Download, ScanLine, Share, Users, X } from "lucide-react";
import { studentLink } from "../src/student-link";
import { OnePhone, readRound } from "./Round";
import { Scanner } from "./Scanner";

const native = location.hostname === "appassets.androidplatform.net";
const installed = native || matchMedia("(display-mode: standalone)").matches || "standalone" in navigator && navigator.standalone === true;
if (!native && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" }).catch(() => {
    document.documentElement.dataset.offline = "unavailable";
  });
}

function App() {
  const [screen, setScreen] = useState<"home" | "scan" | "round">("home");
  const [round, setRound] = useState(readRound);
  const [error, setError] = useState("");
  const [local, setLocal] = useState("");
  const [input, setInput] = useState("");
  const help = useRef<HTMLDialogElement>(null);
  const home = useCallback(() => {
    setRound(readRound());
    setInput("");
    setError("");
    setLocal("");
    setScreen("home");
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && screen === "scan") home();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [screen, home]);
  return <>
    <header>
      <img width="129" height="28" src="logo.svg" alt="PinBoard" />
      {screen === "home" && !installed && <button className="text" onClick={() => help.current?.showModal()}><Download />Install</button>}
    </header>
    <main>
      {screen === "scan" ? <Scanner close={home} /> :
        screen === "round" ? <OnePhone initial={round} close={home} /> :
          <section className="home">
            <div className="art" aria-hidden="true">
              <span /><span /><div><ScanLine strokeWidth={1.7} /></div>
              <svg viewBox="0 0 140 98"><path d="M14 10v16M6 18h16M123 80v12M117 86h12" stroke="#e04c1d" strokeWidth="3" strokeLinecap="round"/><circle cx="125" cy="16" r="4" fill="#6555be"/></svg>
            </div>
            <h1>Join a class</h1>
            <p>Use your teacher’s QR code or link.</p>
            <button className="primary" onClick={() => setScreen("scan")}><ScanLine />Scan QR code</button>
            <div className="divider">or</div>
            <form onSubmit={e => {
              e.preventDefault();
              const url = studentLink(input);
              if (!url) { setError("Paste a full PinBoard student link from your teacher."); return; }
              if (url.startsWith("http:")) { setLocal(url); return; }
              location.assign(url);
            }} autoComplete="off">
              <div className="entry">
                <input required type="text" inputMode="url" spellCheck={false} autoCapitalize="none" aria-label="Student link"
                  value={input} placeholder="Paste class link" onChange={event => { setInput(event.target.value); setError(""); setLocal(""); }} />
                <button aria-label="Join class" disabled={!input.trim()}><ArrowRight /></button>
              </div>
              {error && <p role="alert" className="error">{error}</p>}
              {local && <div className="local"><p>Join only on your teacher’s trusted Wi-Fi. Local answers travel unencrypted.</p>
                <a className="secondary" href={local} rel="noreferrer">Open local class <ArrowUpRight /></a></div>}
            </form>
            <button className="offline" onClick={() => setScreen("round")}>
              <span className="people"><Users /></span>
              <span><strong>{round ? "Resume round" : "Pass the phone"}</strong>
                <small>{round ? round.prompt : "Run a poll or brainstorm offline"}</small>
              </span><ChevronRight />
            </button>
            <small className="offline-error">Stay online to reopen PinBoard. Offline setup wasn’t available.</small>
          </section>}
    </main>
    <dialog ref={help} aria-labelledby="install">
      <div className="row between"><h2 id="install">Install PinBoard</h2>
        <button className="circle" aria-label="Close" onClick={() => help.current?.close()}><X /></button></div>
      <p><strong>iPhone or iPad</strong></p>
      <p>Open this page in Safari. Tap <Share size={16} /> Share, choose <b>Add to Home Screen</b>, turn on <b>Open as Web App</b> if offered, then tap <b>Add</b>.</p>
      <p><strong>Android</strong></p>
      <p>In Chrome, open the menu and choose <b>Add to Home screen</b> or <b>Install app</b>.</p>
      <button className="primary" onClick={() => help.current?.close()}><Check />Got it</button>
    </dialog>
  </>;
}
createRoot(document.getElementById("root")!).render(<App />);
