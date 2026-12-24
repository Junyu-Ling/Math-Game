import { useRef } from "react";
import { useGod } from "../components/GodPeek";

export function ArcadePage({ src, title }: { src: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const god = useGod();
  const href = god ? `${src}${src.includes("?") ? "&" : "?"}god=1` : src;
  const focusGame = () => frame.current?.contentWindow?.focus();
  return (
    <div className="arcade-frame">
      {god ? <p className="god-peek arcade-god">God view on</p> : null}
      <iframe key={href} ref={frame} title={title} src={href} tabIndex={0} onLoad={focusGame} onPointerDown={focusGame} />
    </div>
  );
}
