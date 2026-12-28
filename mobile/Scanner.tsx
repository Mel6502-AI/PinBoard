import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { studentLink } from "../src/student-link";
import { ArrowRight, CameraOff, ScanLine, X } from "lucide-react";

export function Scanner({ close }: { close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [unrelated, setUnrelated] = useState(false);
  const [link, setLink] = useState("");
  useEffect(() => {
    const element = video.current!;
    let stream: MediaStream | undefined;
    let timeout = 0;
    let done = false;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    function stop() {
      done = true;
      clearTimeout(timeout);
      stream?.getTracks().forEach(track => track.stop());
      element.srcObject = null;
    }
    function read() {
      if (done) return;
      if (element.readyState >= 2 && element.videoHeight) {
        const scale = Math.min(1, 840 / Math.max(element.videoWidth, element.videoHeight));
        canvas.width = Math.round(element.videoWidth * scale);
        canvas.height = Math.round(element.videoHeight * scale);
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: "dontInvert" });
        if (code) {
          const url = studentLink(code.data);
          if (url) {
            stop();
            setLink(url);
            return;
          }
          setUnrelated(true);
        }
      }
      timeout = window.setTimeout(read, 160);
    }
    async function begin() {
      try {
        const rear = { facingMode: { exact: "environment" }, width: { ideal: 1280 } };
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: rear, audio: false });
        } catch (error) {
          // A laptop or a single-camera phone might have only a front camera.
          // Never repeat a denied permission request.
          if (done || !(error instanceof DOMException) ||
              !["OverconstrainedError", "NotFoundError"].includes(error.name)) throw error;
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (done) return stop();
        if (document.hidden) { stop(); close(); return; }
        element.srcObject = stream;
        await element.play();
        read();
      } catch {
        if (!done) setError("Allow camera access to scan, or paste your teacher’s link instead.");
        stop();
      }
    }
    function hide() {
      // Some browsers hide the page briefly for a permission prompt.
      if (document.hidden && stream) { stop(); close(); }
    }
    document.addEventListener("visibilitychange", hide);
    void begin();
    return () => { document.removeEventListener("visibilitychange", hide); stop(); };
  }, [close]);
  return <section className="scanner">
    <button type="button" className="circle" onClick={close} aria-label="Close scanner"><X /></button>
    <h1>{link ? "Class link found" : "Scan a QR code"}</h1>
    {!error && !link && <div className="camera"><video muted autoPlay playsInline ref={video} aria-label="Camera preview" /><div /></div>}
    {error ? <><CameraOff className="big" /><p role="alert">{error}</p>
      <button className="primary" onClick={close}>Use a link</button></> :
      link ? <><ScanLine className="big" /><p>Only join a code shared by your teacher.</p>
        <p className="host">{new URL(link).hostname}</p>
        {link.startsWith("http:") && <p>Use trusted Wi-Fi only. Local answers travel unencrypted.</p>}
        <a className="primary" rel="noreferrer" href={link}>Open class <ArrowRight /></a></> :
        <p role="status">{unrelated ? "That’s a different QR code. Look for the one on the PinBoard screen." : "Point your camera at the code on the class board."}</p>}
  </section>;
}
