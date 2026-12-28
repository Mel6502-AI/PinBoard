import { useState, type FormEvent } from "react";
import { Check, ChevronDown, Lightbulb, ListChecks, Palette, Plus, Settings2, X } from "lucide-react";
import { activityType, choiceLabel, send, studioPath, type Activity } from "./api";
import { boardVariables, defaultBoardStyle } from "./board-style";
import { StylePreferences } from "./StylePreferences";
import { ErrorBox, Header } from "./ui";

export function Editor({ activity }: { activity?: Activity }) {
  const params = new URLSearchParams(window.location.search);
  const back = activity ? studioPath(activity.id) : "/";
  const [type, setType] = useState<Activity["type"]>(activity?.type ?? (params.get("type") === "mcq" ? "mcq" : "brainstorm"));
  const [title, setTitle] = useState(activity?.title ?? "");
  const [prompt, setPrompt] = useState(activity?.prompt ?? "");
  const [identity, setIdentity] = useState(activity?.identityMode ?? "anonymous");
  const [limit, setLimit] = useState(String(activity?.entryLimit ?? 3));
  const [length, setLength] = useState(String(activity?.maxEntryLength ?? 60));
  const [multiple, setMultiple] = useState(activity?.selectionMode === "multiple");
  const [options, setOptions] = useState(
    activity?.options?.map(({ text, correct }) => ({ text, correct: Boolean(correct) })) ??
      [{ text: "", correct: false }, { text: "", correct: false }],
  );
  const [style, setStyle] = useState(activity?.boardStyle ?? defaultBoardStyle);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const locked = activity?.hasVotes;
  const brainstorm = type === "brainstorm";
  const example = brainstorm ? "Which words did you hear?" : "Where does the tour begin?";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    if (!prompt.trim()) return setError("Enter a question for your students.");
    if (!brainstorm && !locked && options.some(item => !item.text.trim())) return setError("Fill in each choice or remove the empty ones.");
    if (brainstorm && (!Number(limit) || !Number(length))) return setError("Set the answer limits under Activity settings.");
    setSaving(true);
    const folder = params.get("folder");
    const common = {
      title: title.trim() || prompt.trim().slice(0, 120), prompt, identityMode: identity, boardStyle: style,
      ...(!activity && folder && { folderId: folder }),
    };
    const settings = brainstorm ? { entryLimit: Number(limit), maxEntryLength: Number(length) } :
      locked ? {} : { options, selectionMode: multiple ? "multiple" : "single" };
    try {
      const result = await send<Activity>(activity ? "/api/activities/" + activity.id : "/api/activities",
        { ...common, type, ...settings }, activity ? "PATCH" : "POST");
      window.location.replace(studioPath(result.id));
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      setError(code === "choices_have_votes" ? "This question now has votes. Duplicate it to change the choices." :
        code === "invalid_folder" ? "This folder is unavailable. Return to the library and choose another folder." :
        code === "invalid_answer_key" ? "Choose one correct answer or allow multiple selections." :
        "Couldn’t save. Check your question and connection, then try again.");
      setSaving(false);
    }
  }

  return <>
    <Header back={back} />
    <main className="wrap editor">
      <h1>{activity ? "Edit activity" : "New activity"}</h1>
      <div className="editor-grid">
        <form className="stack editor-form" onSubmit={save}>
          {activity ? <span className="label">{activityType(type)}</span> :
            <div className="segmented" role="group" aria-label="Activity type">
              <button type="button" aria-pressed={brainstorm} onClick={() => setType("brainstorm")}><Lightbulb />Brainstorm</button>
              <button type="button" aria-pressed={!brainstorm} onClick={() => setType("mcq")}><ListChecks />Multiple choice</button>
            </div>}
          <label>Question
            <textarea name="prompt" rows={3} required maxLength={500} placeholder={example} value={prompt} onChange={e => setPrompt(e.target.value)} />
          </label>
          {!brainstorm && <div className="choices">
            <div className="spread"><strong>Choices</strong>
              <label className="check"><input type="checkbox" disabled={locked} checked={multiple} onChange={e => {
                setMultiple(e.target.checked);
                if (!e.target.checked) {
                  const first = options.findIndex(item => item.correct);
                  setOptions(options.map((item, i) => ({ ...item, correct: i === first })));
                }
              }} />Allow multiple answers</label>
            </div>
            <p className="hint">{locked ? "Votes are saved. Duplicate this activity to edit the choices." :
              "Tick the correct answer" + (multiple ? "s" : "") + " to score, or leave all unticked for a poll."}</p>
            {options.map((option, i) => <div key={i} className="choice-edit">
              <span className="letter">{choiceLabel(i)}</span>
              <input aria-label={"Choice " + choiceLabel(i)} required maxLength={160} placeholder={"Choice " + choiceLabel(i)}
                value={option.text} disabled={locked} onChange={e => setOptions(options.map((o, index) => i === index ? { ...o, text: e.target.value } : o))} />
              <button type="button" aria-label={"Mark " + choiceLabel(i) + " correct"} title="Correct answer" disabled={locked}
                className="icon-button correct" aria-pressed={option.correct}
                onClick={() => setOptions(options.map((o, index) => ({ ...o, correct: index === i ? !o.correct : multiple && o.correct })))}><Check /></button>
              {!locked && options.length > 2 && <button type="button" className="icon-button" aria-label={"Remove choice " + choiceLabel(i)}
                onClick={() => setOptions(options.filter((_, index) => i !== index))}><X /></button>}
            </div>)}
            {!locked && options.length < 8 && <button className="button subtle" type="button"
              onClick={() => setOptions([...options, { text: "", correct: false }])}><Plus />Add choice</button>}
          </div>}
          <div className="settings">
            <details>
              <summary><Settings2 />Activity settings<span>{identity === "anonymous" ? "Anonymous" : "Nickname"}{brainstorm && " · " + limit + (limit === "1" ? " answer" : " answers")}</span><ChevronDown /></summary>
              <div className="stack">
                <label>Activity name <small>Optional, for your library</small>
                  <input name="title" maxLength={120} value={title} placeholder={prompt.trim().slice(0, 120) || "Use the question"} onChange={e => setTitle(e.target.value)} />
                </label>
                <label>Students join
                  <select name="identityMode" value={identity} onChange={e => setIdentity(e.target.value as Activity["identityMode"])}>
                    <option value="anonymous">Anonymously</option><option value="nickname">With a nickname</option>
                  </select>
                </label>
                {brainstorm && <div className="limits">
                  <label>Answers per student<input type="number" required min={1} max={10} value={limit} onChange={e => setLimit(e.target.value)} /></label>
                  <label>Characters per answer<input type="number" required min={1} max={100} value={length} onChange={e => setLength(e.target.value)} /></label>
                </div>}
              </div>
            </details>
            <details open={params.get("panel") === "style" || undefined}>
              <summary><Palette />Board style<span className="dots">{style.answers.map((color, i) => <i key={i} style={{ background: color }} />)}</span><ChevronDown /></summary>
              <StylePreferences value={style} onChange={setStyle} />
            </details>
          </div>
          {error && <ErrorBox>{error}</ErrorBox>}
          <div className="form-buttons">
            <a className="button subtle" href={back}>Cancel</a>
            <button className="button primary" disabled={saving}>{saving ? "Saving…" : activity ? "Save changes" : "Create activity"}</button>
          </div>
        </form>
        <aside className="preview">
          <div className="preview-board" style={boardVariables(style)}>
            <h2>{prompt.trim() || example}</h2>
            {brainstorm ? <div className="sample-words"><b>station</b><b>ticket</b><b>train</b><b>journey</b><b>platform</b></div> :
              <div className="sample-choices">{options.map((o, i) => <p key={i}><span className="letter">{choiceLabel(i)}</span>{o.text || "Choice " + choiceLabel(i)}</p>)}</div>}
          </div>
          <p className="hint">Board preview{brainstorm && " · Sample answers"}</p>
        </aside>
      </div>
    </main>
  </>;
}
