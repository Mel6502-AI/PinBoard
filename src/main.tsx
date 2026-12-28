import { createRoot } from "react-dom/client";
import { hostedParticipant } from "./api";
import { Board } from "./Board";
import { EventLibrary } from "./EventLibrary";
import { Participant, StudentEntry } from "./Participant";
import { Studio } from "./Studio";
import favicon from "./brand/pinboard-favicon.svg?inline";
import "./styles.css";

const tabIcon = document.createElement("link");
tabIcon.rel = "icon";
tabIcon.type = "image/svg+xml";
tabIcon.href = favicon;
document.head.append(tabIcon);

const path = window.location.pathname;
const board = path.match(/^\/board\/([\w-]+)\/?$/);
const token = hostedParticipant?.[2] ?? path.match(/^\/join\/([\w-]+)\/?$/)?.[1];
const student = path === "/students" || path.startsWith("/join/");
document.title = (board ? "Class board" : token || student ? "Student" : path === "/" ? "Library" : "Teacher Studio") + " · PinBoard";
createRoot(document.getElementById("root")!).render(
  token ? <Participant token={token} /> :
  student ? <StudentEntry /> :
  board ? <Board id={board[1]} /> :
  path === "/" ? <EventLibrary /> : <Studio />,
);
