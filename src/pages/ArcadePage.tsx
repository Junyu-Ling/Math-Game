import { useRef } from "react";

export function ArcadePage({ src, title }: { src: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const focusGame = () => frame.current?.contentWindow?.focus();
  return (
    <div className="arcade-frame">
      <iframe ref={frame} title={title} src={src} tabIndex={0} onLoad={focusGame} onPointerDown={focusGame} />
    </div>
  );
}
