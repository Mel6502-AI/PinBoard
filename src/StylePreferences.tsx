import { boardThemes, boardVariables, defaultBoardStyle, type BoardStyle } from "./board-style";

function contrast(first: string, second: string) {
  function luminance(hex: string) {
    const channels = [1, 3, 5].map((start) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  }
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + .05) / (values[1] + .05);
}

export function StylePreferences({ value, onChange }: { value: BoardStyle; onChange: (style: BoardStyle) => void }) {
  const colors = [
    { label: "Background", color: value.background, change: (color: string) => onChange({ ...value, background: color }) },
    { label: "Question and text", color: value.text, change: (color: string) => onChange({ ...value, text: color }) },
    { label: "Accent", color: value.accent, change: (color: string) => onChange({ ...value, accent: color }) },
    ...value.answers.map((color, index) => ({
      label: `Answer colour ${index + 1}`, color,
      change: (color: string) => {
        const answers: BoardStyle["answers"] = [...value.answers];
        answers[index] = color;
        onChange({ ...value, answers });
      },
    })),
  ];
  const lowContrast = [value.text, value.accent, ...value.answers].some((color) => contrast(color, value.background) < 4.5);
  return <div className="style-preferences">
    <p>Choose a theme, then mix its colours to suit this question.</p>
    <div className="theme-presets" role="group" aria-label="Whiteboard themes">
      {boardThemes.map((theme) => <button type="button" key={theme.name} aria-pressed={JSON.stringify(theme.style) === JSON.stringify(value)} onClick={() => onChange(theme.style)}>
        <span style={{ background: theme.style.background, color: theme.style.text }}><b>Aa</b><i style={{ background: theme.style.accent }} /></span>{theme.name}
      </button>)}
    </div>
    <div className="style-workspace">
      <div className="style-colours">{colors.map(({ label, color, change }) => <label key={label}>{label}<div><input type="color" aria-label={label} value={color} onChange={(event) => change(event.target.value)} /><code>{color}</code></div></label>)}</div>
      <div className="style-preview" style={boardVariables(value)} aria-label="Whiteboard style preview">
        <span>Scan to join</span><h3>What comes to mind?</h3>
        <div><b>Curiosity</b><b>Ideas</b><b>Discovery</b></div>
      </div>
    </div>
    {lowContrast && <p className="contrast-note" role="status">Some colours may be hard to read against this background. Try a darker text or a lighter background.</p>}
    <button type="button" className="button button-quiet" onClick={() => onChange(defaultBoardStyle)}>Reset to light</button>
  </div>;
}
