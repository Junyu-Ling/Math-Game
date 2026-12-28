import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useGod } from "../components/GodPeek";

/** immersive: on phones held sideways the game takes the whole screen and offers its own way home. */
export function ArcadePage({ src, title, immersive = false }: { src: string; title: string; immersive?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const god = useGod();
  const href = god ? `${src}${src.includes("?") ? "&" : "?"}god=1` : src;
  const focusGame = () => frame.current?.contentWindow?.focus();
  const navigate = useNavigate();
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      if ((e.data as { type?: string } | null)?.type === "arcade-home") navigate("/");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [navigate]);
  return (
    <div className={`arcade-frame${immersive ? " is-immersive" : ""}`}>
      {god ? <p className="god-peek arcade-god">God view on</p> : null}
      <iframe key={href} ref={frame} title={title} src={href} tabIndex={0} allow="fullscreen; autoplay" onLoad={focusGame} onPointerDown={focusGame} />
    </div>
  );
}
