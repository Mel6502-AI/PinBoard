import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Check, CircleCheck, Send } from "lucide-react";
import { activityType, api, choiceLabel, send, useResource, type Activity } from "./api";
import { ErrorBox, Mark } from "./ui";

function StudentPage({ children }: { children: ReactNode }) {
  return <main className="student"><Mark />{children}</main>;
}

export function StudentEntry() {
  const [error, setError] = useState(false);
  function follow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const url = new URL(String(new FormData(event.currentTarget).get("link")));
      const hosted = url.origin === "https://melvynkui.com" && /^\/sharedboard\/live\/[\w-]{24}\/join\/[\w-]{32}$/.test(url.pathname);
      const tunnel = url.protocol === "https:" && /^[a-z0-9-]+\.trycloudflare\.com$/.test(url.hostname);
      const local = url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname);
      if (url.username || url.password || !(hosted || ((tunnel || local) && /^\/join\/[\w-]{32}$/.test(url.pathname)))) {
        throw new Error();
      }
      window.location.assign(url.origin + url.pathname);
    } catch { setError(true); }
  }
  return <StudentPage>
    <h1>Join an activity</h1>
    <p>Scan your teacher’s QR code or paste the link here.</p>
    <form onSubmit={follow} className="stack">
      <label>Student link<input type="url" name="link" placeholder="Paste link" required /></label>
      {error && <ErrorBox>Use the full PinBoard link from your teacher.</ErrorBox>}
      <button className="button primary">Continue <ArrowRight /></button>
    </form>
  </StudentPage>;
}

type Own = { brainstormEntries?: Array<{ id: string; text: string }>; mcqSelection?: string[] };
function recall(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function Participant({ token }: { token: string }) {
  const key = "sharedboard:" + token;
  const path = "/api/sessions/" + token;
  const [capability, setCapability] = useState(() => recall(key));
  const [own, setOwn] = useState<Own | null>(null);
  const [nickname, setNickname] = useState("");
  const [text, setText] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [remember, setRemember] = useState(true);
  const [retry, setRetry] = useState(0);
  const state = useResource<{ activity: Activity }>(path, capability ? 4000 : 22000, capability);
  const activity = state.data?.activity;
  const joined = Boolean(capability && own);
  const entries = own?.brainstormEntries ?? [];
  const saved = own?.mcqSelection ?? [];
  const selected = selection.filter(id => activity?.options?.some(option => option.id === id));
  const same = saved.length === selected.length && saved.every(id => selected.includes(id));

  function reset() {
    try { localStorage.removeItem(key); } catch { /* Storage can be unavailable in private tabs. */ }
    setCapability(null);
    setSelection([]);
    setOwn(null);
    setError("Join again to continue.");
  }

  useEffect(() => {
    if (!capability || own) return;
    const controller = new AbortController();
    api<Own>(path + "/me", { headers: { Authorization: "Bearer " + capability }, signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        setOwn(result);
        setSelection(result.mcqSelection ?? []);
        setError("");
      }).catch(reason => {
        if (controller.signal.aborted) return;
        if (reason.message === "invalid_capability") reset();
        else setError("Couldn’t restore your answers.");
      });
    return () => controller.abort();
  }, [capability, own, retry, path]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || !activity) return;
    setSending(true);
    setError("");
    try {
      if (!capability) {
        const result = await send<{ capability: string }>(path + "/join", activity.identityMode === "nickname" ? { nickname } : {});
        try { localStorage.setItem(key, result.capability); } catch { setRemember(false); }
        setOwn({});
        setCapability(result.capability);
      } else if (activity.type === "brainstorm") {
        const entry = await send<{ id: string; text: string }>(path + "/brainstorm", { text }, "POST", capability);
        setOwn({ brainstormEntries: [...entries, entry] });
        setText("");
      } else {
        await send(path + "/mcq", { optionIds: selected }, "PUT", capability);
        setOwn({ mcqSelection: selected });
      }
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      if (code === "invalid_capability") reset();
      else if (code === "entry_limit_reached") {
        setOwn(null);
        setError("You’ve sent all your answers.");
      } else if (code === "activity_not_open") setError("The teacher has paused responses.");
      else if (code === "invalid_selection") setError("The choices changed. Select your answer again.");
      else if (code === "rate_limited") setError("Please wait a minute before trying again.");
      else setError("Couldn’t confirm your submission. Check your connection and try again.");
      state.refresh();
    } finally { setSending(false); }
  }

  if (state.error === "session_not_available") return <StudentPage>
    <h1>This link has ended.</h1><p>Ask your teacher for the current QR code.</p>
  </StudentPage>;
  if (!activity) return <StudentPage>{state.error ?
    <ErrorBox retry={state.refresh}>Can’t connect. Check your internet connection or ask your teacher for a new link.</ErrorBox> :
    <p role="status">Connecting…</p>}</StudentPage>;

  const limit = activity.entryLimit ?? 1;
  const max = activity.maxEntryLength ?? 100;
  const paused = activity.state !== "open";
  const disabled = sending || paused || Boolean(state.error);
  const multiple = activity.selectionMode === "multiple";
  const nicknameRequired = activity.identityMode === "nickname";
  return <StudentPage>
    <div className="spread">
      <span className="label">{activityType(activity.type)}</span>
      {joined && !state.error && <span className={"status " + (paused ? "" : "live")}>{paused ? "Paused" : "Connected"}</span>}
    </div>
    <h1>{activity.prompt}</h1>
    {state.error && <ErrorBox retry={state.refresh}>Connection lost. Trying to reconnect…</ErrorBox>}
    {paused && <div className="library-note" role="status">Responses are paused. <button type="button" className="text-button" onClick={state.refresh}>Check again</button></div>}
    {capability && !own ? (error ? <ErrorBox retry={() => { setError(""); setRetry(x => x + 1); }}>{error}</ErrorBox> :
      <p role="status">Restoring your answers…</p>) :
      <form className="stack" onSubmit={submit}>
        {!joined ? <>
          {nicknameRequired ? <label>Nickname<input autoComplete="nickname" maxLength={40} required disabled={sending}
            placeholder="Enter a nickname" value={nickname} onChange={e => setNickname(e.target.value)} /></label> :
            <p>You’ll join anonymously. Your teacher can share answers on the class board.</p>}
          <button className="button primary" disabled={disabled || (nicknameRequired && !nickname.trim())}>
            {sending ? "Joining…" : "Join activity"}<ArrowRight />
          </button>
        </> : activity.type === "brainstorm" ? <>
          {entries.length < limit && <>
            <label>Your answer
              <textarea rows={3} maxLength={max} value={text} required disabled={sending} placeholder="Type your answer"
                onChange={e => { setText(e.target.value); setError(""); }} />
              <span className="spread hint"><span>{limit - entries.length} remaining</span><span>{text.length} / {max}</span></span>
            </label>
            <button className="button primary" disabled={disabled || !text.trim()}>{sending ? "Sending…" : "Send answer"}<Send /></button>
          </>}
          {entries.length > 0 && <section className="sent">
            <h2 role="status"><CircleCheck />{entries.length >= limit ? "All answers sent" : "Sent answers"}</h2>
            <ol>{entries.map(entry => <li key={entry.id}>{entry.text}</li>)}</ol>
          </section>}
        </> : <>
          <fieldset className="student-options">
            <legend>{multiple ? "Choose all that apply" : "Choose one answer"}</legend>
            {activity.options?.map((option, i) => {
              const checked = selected.includes(option.id);
              return <label key={option.id}>
                <input type={multiple ? "checkbox" : "radio"} name="answer" checked={checked} disabled={disabled}
                  onChange={() => {
                    setError("");
                    setSelection(multiple ? checked ? selected.filter(id => id !== option.id) : [...selected, option.id] : [option.id]);
                  }} />
                <span className="letter">{choiceLabel(i)}</span><span>{option.text}</span>{checked && <Check />}
              </label>;
            })}
          </fieldset>
          <button className="button primary" disabled={disabled || !selected.length || same}>
            {sending ? "Saving…" : same && saved.length ? <><Check />Answer saved</> : saved.length ? "Update answer" : "Send answer"}
          </button>
          <p role="status" className="hint">{saved.length > 0 && (same ? "Saved. You can change your answer while responses are open." : "Your changes haven’t been sent yet.")}</p>
        </>}
        {error && <ErrorBox>{error}</ErrorBox>}
        {!remember && <p className="hint">Keep this tab open. Your browser can’t restore answers after a reload.</p>}
      </form>}
  </StudentPage>;
}
