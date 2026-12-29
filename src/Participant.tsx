import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Check, CircleCheck, Send } from "lucide-react";
import { activityType, api, choiceLabel, send, useResource, type Activity } from "./api";
import { studentLink } from "./student-link";
import { ErrorBox, Mark } from "./ui";

function StudentPage({ children }: { children: ReactNode }) {
  return <main className="student"><Mark />{children}</main>;
}

export function StudentEntry() {
  const [error, setError] = useState(false);
  function follow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const link = studentLink(String(new FormData(event.currentTarget).get("link")), true);
    if (link) window.location.assign(link);
    else setError(true);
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
type Question = { activity: Activity; joinToken?: string; capability?: string };
const lessonKey = (token: string) => "pinboard:lesson:" + token;

function recall(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function Participant({ token }: { token: string }) {
  const [pass, setPass] = useState(() => recall(lessonKey(token)));
  const [remember, setRemember] = useState(true);
  const state = useResource<Question>(pass ? "/api/lesson" : "/api/sessions/" + token,
    pass ? 2000 : 22000, pass, pass ? "POST" : "GET");
  const current = state.data?.joinToken ?? token;
  const { refresh } = state;
  const ended = state.error === "session_not_available";

  useEffect(() => {
    if (!pass || ended) return;
    function catchUp() { if (!document.hidden) refresh(); }
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("pageshow", catchUp);
    window.addEventListener("online", catchUp);
    return () => {
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("pageshow", catchUp);
      window.removeEventListener("online", catchUp);
    };
  }, [pass, ended, refresh]);

  useEffect(() => {
    if (!pass) return;
    if (ended) {
      try { localStorage.removeItem(lessonKey(current)); } catch { /* Storage is optional. */ }
      return;
    }
    // Keep the address shareable. The private pass never goes in the URL.
    const previous = window.location.pathname.split("/")[2];
    try {
      localStorage.setItem(lessonKey(current), pass);
      if (current !== previous) localStorage.removeItem(lessonKey(previous));
    } catch { setRemember(false); }
    if (current !== previous) {
      window.history.replaceState(null, "", "/join/" + current);
      window.scrollTo(0, 0);
    }
  }, [pass, current, ended]);

  if (ended) return <StudentPage>
    <h1>This link has ended.</h1><p>Ask your teacher for the current QR code.</p>
  </StudentPage>;
  if (!state.data) return <StudentPage>{state.error ?
    <ErrorBox retry={refresh}>Can’t connect. Check your connection and keep this tab open.</ErrorBox> :
    <p role="status">Connecting…</p>}</StudentPage>;

  // A new invitation remounts the form, including drafts, selections and
  // any pending submission. A late response can only update the old form.
  return <AnswerForm key={current} token={current} question={state.data} pass={pass}
    follow={setPass} remember={remember} connectionError={state.error} refresh={refresh} />;
}

function AnswerForm({ token, question, pass, follow, remember, connectionError, refresh }: {
  token: string; question: Question; pass: string | null; follow: (pass: string) => void;
  remember: boolean; connectionError: string; refresh: () => void;
}) {
  const key = "sharedboard:" + token;
  const path = "/api/sessions/" + token;
  const [localCapability, setCapability] = useState(() => pass ? null : recall(key));
  const capability = question.capability ?? localCapability;
  const [own, setOwn] = useState<Own | null>(null);
  const [nickname, setNickname] = useState("");
  const [text, setText] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const { activity } = question;
  const joined = Boolean(capability && own);
  const entries = own?.brainstormEntries ?? [];
  const saved = own?.mcqSelection ?? [];
  const selected = selection.filter(id => activity.options?.some(option => option.id === id));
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
    let timer: number;
    api<Own>(path + "/me", {
      headers: { Authorization: "Bearer " + capability },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
    })
      .then(result => {
        if (controller.signal.aborted) return;
        setOwn(result);
        setSelection(result.mcqSelection ?? []);
        setError("");
      }).catch(reason => {
        if (controller.signal.aborted) return;
        if (reason.message === "invalid_capability") {
          if (pass) refresh();
          else reset();
        } else {
          setError("Couldn’t restore your answers. Trying again…");
          timer = window.setTimeout(() => setRetry(x => x + 1), 3000);
        }
      });
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [capability, own, retry, path, pass, refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || connectionError || activity.state !== "open") return;
    setSending(true);
    setError("");
    try {
      if (!capability) {
        const result = await send<{ capability: string; lessonPass?: string }>(path + "/join",
          activity.identityMode === "nickname" ? { nickname } : {}, "POST", pass ?? undefined);
        if (result.lessonPass) follow(result.lessonPass);
        else try { localStorage.setItem(key, result.capability); } catch { /* This tab still works. */ }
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
      if (code === "invalid_capability") {
        if (!pass) reset();
      }
      else if (code === "entry_limit_reached") {
        setOwn(null);
        setError("You’ve sent all your answers.");
      } else if (code === "activity_not_open") setError("The teacher has paused responses.");
      else if (code === "invalid_selection") setError("The choices changed. Select your answer again.");
      else if (code === "rate_limited") setError("Please wait a minute before trying again.");
      else setError("Couldn’t confirm your submission. Check your connection and try again.");
      refresh();
    } finally { setSending(false); }
  }

  const limit = activity.entryLimit ?? 1;
  const max = activity.maxEntryLength ?? 100;
  const paused = activity.state !== "open";
  const disabled = sending || paused || Boolean(connectionError);
  const multiple = activity.selectionMode === "multiple";
  const nicknameRequired = activity.identityMode === "nickname";
  return <StudentPage>
    <div className="spread">
      <span className="label">{activityType(activity.type)}</span>
      {joined && !connectionError && <span className={"status " + (paused ? "" : "live")}>{paused ? "Paused" : "Connected"}</span>}
    </div>
    <h1 aria-live="polite">{activity.prompt}</h1>
    {connectionError && <ErrorBox retry={refresh}>Connection lost. Trying to reconnect… If class has ended, you can close this tab.</ErrorBox>}
    {paused && <div className="library-note" role="status">Responses are paused. <button type="button" className="text-button" onClick={refresh}>Check again</button></div>}
    {capability && !own ? (error ? <ErrorBox retry={() => { setError(""); setRetry(x => x + 1); }}>{error}</ErrorBox> :
      <p role="status">Restoring your answers…</p>) :
      <form className="stack" onSubmit={submit}>
        {!joined ? pass && paused ? null : <>
          {nicknameRequired ? <label>Nickname<input autoComplete="nickname" maxLength={40} required disabled={sending}
            placeholder="Enter a nickname" value={nickname} onChange={e => setNickname(e.target.value)} /></label> :
            <p>You’ll join anonymously. Your teacher can share answers on the class board.</p>}
          {nicknameRequired && <p className="hint">We’ll reuse your nickname for questions that ask for it in this lesson.</p>}
          <button className="button primary" disabled={disabled || (nicknameRequired && !nickname.trim())}>
            {sending ? "Joining…" : pass ? "Continue" : "Join activity"}<ArrowRight />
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
        {pass && remember && <p className="hint">Keep this tab open. The next question will appear here.</p>}
        {!remember && <p className="hint">Keep this tab open. Your browser can’t restore answers after a reload.</p>}
      </form>}
  </StudentPage>;
}
