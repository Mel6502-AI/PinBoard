import { Check, Eye, EyeOff, MessageSquareText, UsersRound } from "lucide-react";
import { useState } from "react";
import { choiceLabel, send, type Activity, type Results } from "./api";
import { ErrorBox } from "./ui";

export function Bars({ results, teacher = false }: { results: Results; teacher?: boolean }) {
  return <div className="bars">
    {results.options?.map((option, i) => <div className="bar" key={option.id}>
      <div className="bar-caption">
        <span className="letter">{choiceLabel(i)}</span>
        <span>{option.text}{teacher && option.correct && <span className="key-mark" aria-label="Correct answer"><Check /></span>}</span>
        <strong>{option.percentage}%</strong>
        <small>{option.count} {option.count === 1 ? "vote" : "votes"}</small>
      </div>
      <div className="bar-track"><i style={{ width: option.percentage + "%" }} /></div>
    </div>)}
    {teacher && results.correctCount !== undefined && <p>{results.correctCount} correct · {results.incorrectCount} incorrect</p>}
  </div>;
}

export function Cloud({ items }: { items: NonNullable<Results["frequencies"]> }) {
  const highest = items[0]?.count ?? 1;
  return <div className="cloud">{items.map(item => {
    const scale = highest === 1 ? 1 : .75 + .8 * Math.sqrt(item.count / highest);
    return <span key={item.text} style={{ fontSize: (item.text.length > 24 ? Math.min(1, scale) : scale) + "em" }}>
      {item.text}{item.count > 1 && <sup>×{item.count}</sup>}
    </span>;
  })}</div>;
}

export function ResultsPanel({ activity, results, refresh }: { activity: Activity; results: Results; refresh: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function moderate(id: string, hidden: boolean) {
    setError("");
    setBusy(true);
    try {
      await send("/api/activities/" + activity.id + "/responses/" + id + "/moderation", { hidden }, "PATCH");
      refresh();
    } catch { setError("Couldn’t update that answer. Try again."); }
    finally { setBusy(false); }
  }
  return <>
    <div className="counts">
      <span><UsersRound /><b>{results.joinedCount}</b> joined</span>
      <span><MessageSquareText /><b>{results.respondedCount}</b> responded</span>
      {activity.type === "brainstorm" && <span><b>{results.rawResponseCount}</b> {results.rawResponseCount === 1 ? "answer" : "answers"}</span>}
    </div>
    {error && <ErrorBox>{error}</ErrorBox>}
    {activity.type === "mcq" ? <Bars results={results} teacher /> :
      !results.entries?.length ? <div className="empty"><MessageSquareText /><p>Student answers will appear here.</p></div> :
        <>
          <p className="hint">Hide individual answers to leave them off the class board.</p>
          <ul className="entries">{[...results.entries].reverse().map(entry =>
            <li key={entry.id} className={entry.hidden ? "muted" : ""}>
              <span>{entry.text}</span>
              <button disabled={busy} className="button subtle" aria-label={(entry.hidden ? "Show " : "Hide ") + entry.text}
                onClick={() => void moderate(entry.id, !entry.hidden)}>
                {entry.hidden ? <><EyeOff />Show</> : <><Eye />Hide</>}
              </button>
            </li>)}
          </ul>
        </>}
  </>;
}
