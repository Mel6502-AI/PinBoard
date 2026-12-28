import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ChartNoAxesColumn, Check, Eye, EyeOff, Lightbulb, Plus, Trash2, X } from "lucide-react";

export type Round = {
  prompt: string;
  choices: string[];
  answers: string[];
};

const key = "pinboard.onePhone.v1";
export function readRound(): Round | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (!value || typeof value.prompt !== "string" || !Array.isArray(value.choices) || !Array.isArray(value.answers) ||
        ![...value.choices, ...value.answers].every(item => typeof item === "string")) return null;
    return value;
  } catch { return null; }
}

export function OnePhone({ initial, close }: { initial: Round | null; close: () => void }) {
  const [round, setRound] = useState<Round | null>(initial);
  const [saved, setSaved] = useState(true);
  const [stage, setStage] = useState<"submit" | "pass" | "reveal" | "end">(initial?.answers.length ? "pass" : "submit");
  useEffect(() => {
    if (!round) return;
    try { localStorage.setItem(key, JSON.stringify(round)); }
    catch { setSaved(false); }
  }, [round]);
  const count = round?.answers.length ?? 0;
  function end() {
    try { localStorage.removeItem(key); }
    catch { if (readRound()) { setSaved(false); return; } }
    close();
  }
  return <section className="round">
    <div className="row between">
      <button className="text" onClick={close}><ArrowLeft />Home</button>
      {round && <button className="text stop" onClick={() => setStage("end")}><Trash2 />End round</button>}
    </div>
    {!round ? <Prepare start={setRound}/> : stage === "end" ? <div className="stack">
      <h1>End this round?</h1>
      <p>The question and all answers will be deleted from this phone.</p>
      <button className="primary red" onClick={end}>Delete round</button>
      <button className="secondary" onClick={() => setStage(count ? "pass" : "submit")}>Keep round</button>
    </div> : <div className="stack">
      <div className="eyebrow">{count} {count === 1 ? "response" : "responses"} · {round.choices.length ? "Poll" : "Brainstorm"}</div>
      <h1>{round.prompt}</h1>
      {stage === "submit" ? <Respond choices={round.choices} answer={answer => {
        setRound({ ...round, answers: [...round.answers, answer] });
        setStage("pass");
      }}/> : stage === "pass" ? <>
        <p className="success" role="status"><Check />Answer recorded</p>
        <p>Pass the phone to the next person. Previous answers stay hidden.</p>
        <button className="primary" onClick={() => setStage("submit")}>Next person <ArrowRight /></button>
        <button className="secondary" onClick={() => setStage("reveal")}><Eye />Reveal answers</button>
      </> : <>
        <Results round={round}/>
        <button className="secondary" onClick={() => setStage("pass")}><EyeOff />Hide answers</button>
      </>}
      {!saved && <small role="alert">Storage unavailable. Keep this screen open to continue the round.</small>}
    </div>}
  </section>;
}

function Prepare({ start }: { start: (round: Round) => void }) {
  const [poll, setPoll] = useState(true);
  const [choices, setChoices] = useState(["", ""]);
  const [error, setError] = useState("");
  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = String(new FormData(event.currentTarget).get("question")).trim();
    const options = poll ? choices.map(text => text.trim()) : [];
    if (!prompt || options.some(value => !value)) { setError("Fill in the question and each choice."); return; }
    if (new Set(options.map(value => value.toLocaleLowerCase())).size !== options.length) { setError("Give each choice a different name."); return; }
    start({ prompt, choices: options, answers: [] });
  }
  return <form className="stack" onSubmit={begin} autoComplete="off">
    <h1>Pass the phone</h1>
    <p>Ask one question and take turns answering. This round stays on this device until you end it.</p>
    <div className="toggle" role="group" aria-label="Question type">
      <button type="button" aria-pressed={poll} onClick={() => { setPoll(true); setError(""); }}><ChartNoAxesColumn />Poll</button>
      <button type="button" aria-pressed={!poll} onClick={() => { setPoll(false); setError(""); }}><Lightbulb />Brainstorm</button>
    </div>
    <label>Question<textarea name="question" rows={2} maxLength={240} required placeholder="What should we try next?" /></label>
    {poll && <div className="choices">
      {choices.map((choice, i) => <div key={i} className="row">
        <input value={choice} maxLength={80} required aria-label={"Choice " + (i + 1)} placeholder={"Choice " + (i + 1)}
          onChange={event => setChoices(choices.map((text, index) => i === index ? event.target.value : text))} />
        {choices.length > 2 && <button className="circle" type="button" aria-label={"Remove choice " + (i+1)}
          onClick={() => setChoices(choices.filter((_, index) => i !== index))}><X /></button>}
      </div>)}
      {choices.length < 6 && <button className="text" type="button" onClick={() => setChoices([...choices, ""])}><Plus />Add choice</button>}
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary">Start round <ArrowRight /></button>
  </form>;
}

function Respond({ choices, answer }: { choices: string[]; answer: (value: string) => void }) {
  const [value, setValue] = useState("");
  return <form className="stack" autoComplete="off" onSubmit={e => {
    e.preventDefault();
    if (value.trim()) answer(value.trim());
  }}>
    {choices.length ? <div className="choices">
      {choices.map(text => <label key={text} className="radio"><input type="radio" name="answer" checked={text === value}
        onChange={() => setValue(text)} />{text}</label>)}
    </div> : <label>Your answer<textarea required maxLength={100} rows={2} value={value} onChange={event => setValue(event.target.value)} /></label>}
    <button className="primary" disabled={!value.trim()}>Record answer <Check /></button>
  </form>;
}

function Results({ round }: { round: Round }) {
  const totals = new Map<string, { text: string; count: number }>();
  for (const text of [...round.choices, ...round.answers]) {
    const key = text.toLocaleLowerCase();
    if (!totals.has(key)) totals.set(key, { text, count: 0 });
  }
  for (const text of round.answers) totals.get(text.toLocaleLowerCase())!.count++;
  const rows = [...totals.values()];
  if (!round.choices.length) rows.sort((a, b) => b.count - a.count);
  return <ul aria-label="Results">{rows.map(({ text, count }) => <li key={text}>
    <div className="row between"><strong>{text}</strong><span>{count}</span></div>
    <progress max={round.answers.length} value={count} aria-label={text} />
  </li>)}</ul>;
}
