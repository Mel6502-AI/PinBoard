import type { CSSProperties } from "react";

export type BoardStyle = {
  background: string;
  text: string;
  accent: string;
  answers: [string, string, string];
};

export const boardThemes: Array<{ name: string; style: BoardStyle }> = [
  { name: "Multicolor", style: { background: "#ffffff", text: "#202546", accent: "#53756a", answers: ["#2258a9", "#a73258", "#147354"] } },
  { name: "Light", style: { background: "#ffffff", text: "#202546", accent: "#53756a", answers: ["#202546", "#53756a", "#a56c4b"] } },
  { name: "Dark", style: { background: "#191c26", text: "#f4f3f7", accent: "#b2c8f5", answers: ["#f4f3f7", "#b2c8f5", "#e9bdde"] } },
  { name: "Green", style: { background: "#eaf3e8", text: "#203a2b", accent: "#2f6346", answers: ["#203a2b", "#2f6346", "#785b2d"] } },
  { name: "Blue", style: { background: "#eaf1fb", text: "#203b60", accent: "#335f9c", answers: ["#203b60", "#335f9c", "#675085"] } },
  { name: "Pink", style: { background: "#fbeef3", text: "#573044", accent: "#955073", answers: ["#573044", "#955073", "#625286"] } },
  { name: "Yellow", style: { background: "#fff5d6", text: "#493b1d", accent: "#79611d", answers: ["#493b1d", "#79611d", "#86513e"] } },
  { name: "Purple", style: { background: "#f1edfb", text: "#3c2f5e", accent: "#745396", answers: ["#3c2f5e", "#745396", "#426975"] } },
  { name: "Red", style: { background: "#fbece9", text: "#592f2b", accent: "#9a4b42", answers: ["#592f2b", "#9a4b42", "#725435"] } },
];

export const defaultBoardStyle = boardThemes[0].style;

export function boardVariables(style: BoardStyle): CSSProperties {
  return {
    "--board-bg": style.background, "--board-text": style.text,
    "--board-accent": style.accent, "--board-answer-1": style.answers[0],
    "--board-answer-2": style.answers[1], "--board-answer-3": style.answers[2],
  } as CSSProperties;
}
