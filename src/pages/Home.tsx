import { Link } from "react-router-dom";
import { MahjongTile } from "../components/MahjongTile";
import { FlipFace, MiniPoker, UnoFace } from "../components/PlayingCard";
import { SlotGlyph } from "../games/slots/SlotsPage";
import type { SymbolId } from "../games/slots/engine";
import { CATALOG, CATEGORIES, categoryOf, type CatalogGame, type CatalogPreview } from "../lib/weeks";

const SLOT_PREVIEW: SymbolId[] = ["cherry", "seven", "bar", "wild", "lemon", "bell", "orange", "plum"];

const ARCADE: { href: string; code: string; name: string; blurb: string; preview: "pac" | "iwanna" | "pvz" | "jelly" }[] = [
  {
    href: "/play/dotdash",
    code: "DASH",
    name: "Dot Dash",
    blurb: "Eat every dot in the maze while four chasers hunt you. Corner early. Arrow keys.",
    preview: "pac",
  },
  {
    href: "/play/igonna",
    code: "IGONNA",
    name: "I Gonna",
    blurb: "Four needle rooms. Shift or Space jumps, Z shoots, R restarts at the last save.",
    preview: "iwanna",
  },
  {
    href: "/play/lawn",
    code: "LAWN",
    name: "Lawn Guard",
    blurb: "Cute 2D lawn defense: levels 1-1 to 1-10, then Endless. Collect sun, plant the row, hold the house.",
    preview: "pvz",
  },
  {
    href: "/play/jelly",
    code: "JELLY",
    name: "Jelly Stack",
    blurb: "A glass tank of squishy 3D jelly: blocks squash, wobble and burst when a row clears.",
    preview: "jelly",
  },
];

function Preview({ kind }: { kind: CatalogPreview }) {
  if (kind === "coda") {
    return (
      <div className="preview-row">
        <MahjongTile mini hide={false} tile={{ color: "black", value: 2, revealed: true }} />
        <MahjongTile mini hide={false} tile={{ color: "white", value: 5, revealed: true }} />
        <MahjongTile mini hide={false} tile={{ color: "white", value: "joker", revealed: true }} />
      </div>
    );
  }
  if (kind === "flip") {
    return (
      <div className="preview-row">
        <FlipFace card={{ id: "p1", kind: "number", value: 7 }} />
        <FlipFace card={{ id: "p2", kind: "freeze" }} />
      </div>
    );
  }
  if (kind === "bj") {
    return (
      <div className="preview-row">
        <MiniPoker rank="A" suit="S" />
        <MiniPoker rank="K" suit="H" />
      </div>
    );
  }
  if (kind === "hold") {
    return (
      <div className="preview-row">
        <MiniPoker rank="A" suit="S" />
        <MiniPoker rank="K" suit="H" />
        <MiniPoker rank="7" suit="D" />
      </div>
    );
  }
  if (kind === "uno") {
    return (
      <div className="preview-row">
        <UnoFace card={{ id: "u1", color: "red", kind: "number", value: 7 }} />
        <UnoFace card={{ id: "u2", color: "yellow", kind: "skip" }} />
        <UnoFace card={{ id: "u3", color: "black", kind: "wild4" }} />
      </div>
    );
  }
  if (kind === "halli") {
    return (
      <div className="preview-row">
        <div className="hg-card fruit-cherry mini" aria-hidden>
          <div className="hg-card-inner">
            <span className="hg-fruit">🍒</span>
            <span className="hg-fruit">🍒</span>
            <span className="hg-fruit">🍒</span>
          </div>
        </div>
        <div className="hg-card fruit-banana mini" aria-hidden>
          <div className="hg-card-inner">
            <span className="hg-fruit">🍌</span>
            <span className="hg-fruit">🍌</span>
          </div>
        </div>
        <div className="hg-card fruit-lemon mini" aria-hidden>
          <div className="hg-card-inner">
            <span className="hg-fruit">🍋</span>
          </div>
        </div>
      </div>
    );
  }
  if (kind === "ecard") {
    return (
      <div className="preview-row preview-ecard">
        <img src="/ecard-emperor.png" alt="Emperor" />
        <img src="/ecard-citizen.png" alt="Citizen" />
        <img src="/ecard-slave.png" alt="Slave" />
      </div>
    );
  }
  if (kind === "gomoku") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview home-preview-gomoku" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <defs>
              <radialGradient id="gomo-b" cx="35%" cy="30%" r="65%">
                <stop offset="0%" stopColor="#555" />
                <stop offset="55%" stopColor="#1a1a1a" />
                <stop offset="100%" stopColor="#050505" />
              </radialGradient>
              <radialGradient id="gomo-w" cx="35%" cy="30%" r="65%">
                <stop offset="0%" stopColor="#fff" />
                <stop offset="70%" stopColor="#ece6dc" />
                <stop offset="100%" stopColor="#cfc6b8" />
              </radialGradient>
            </defs>
            {[16, 34, 52, 70, 88, 106].map((x) => (
              <line key={`vx${x}`} x1={x} y1="12" x2={x} y2="66" stroke="#94a3b8" strokeOpacity="0.55" strokeWidth="0.9" />
            ))}
            {[16, 34, 52, 66].map((y) => (
              <line key={`hy${y}`} x1="16" y1={y} x2="106" y2={y} stroke="#94a3b8" strokeOpacity="0.55" strokeWidth="0.9" />
            ))}
            {[
              [16, 34],
              [34, 34],
              [52, 34],
              [70, 34],
              [88, 34],
            ].map(([cx, cy], i) => (
              <circle key={`b${i}`} cx={cx} cy={cy} r="6" fill="url(#gomo-b)" />
            ))}
            <circle cx="52" cy="52" r="6" fill="url(#gomo-w)" stroke="#b8aea0" strokeWidth="0.6" />
            <circle cx="70" cy="66" r="6" fill="url(#gomo-w)" stroke="#b8aea0" strokeWidth="0.6" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "ttt") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview home-preview-ttt" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <line x1="46" y1="12" x2="46" y2="66" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="74" y1="12" x2="74" y2="66" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="26" y1="30" x2="94" y2="30" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="26" y1="48" x2="94" y2="48" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
            <g stroke="#0f172a" strokeWidth="3.2" strokeLinecap="round">
              <line x1="28" y1="14" x2="42" y2="26" />
              <line x1="42" y1="14" x2="28" y2="26" />
            </g>
            <circle cx="60" cy="39" r="7.5" fill="none" stroke="#dc2626" strokeWidth="3" />
            <g stroke="#0f172a" strokeWidth="3.2" strokeLinecap="round">
              <line x1="80" y1="52" x2="94" y2="64" />
              <line x1="94" y1="52" x2="80" y2="64" />
            </g>
            <circle cx="32" cy="57" r="7.5" fill="none" stroke="#dc2626" strokeWidth="3" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "c4") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview home-preview-c4" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <defs>
              <radialGradient id="c4-red" cx="32%" cy="28%" r="70%">
                <stop offset="0%" stopColor="#fca5a5" />
                <stop offset="55%" stopColor="#dc2626" />
                <stop offset="100%" stopColor="#7f1d1d" />
              </radialGradient>
              <radialGradient id="c4-yel" cx="32%" cy="28%" r="70%">
                <stop offset="0%" stopColor="#fde68a" />
                <stop offset="55%" stopColor="#eab308" />
                <stop offset="100%" stopColor="#854d0e" />
              </radialGradient>
            </defs>
            {[0, 1, 2, 3, 4].flatMap((col) =>
              [0, 1, 2, 3].map((row) => {
                const cx = 28 + col * 16;
                const cy = 18 + row * 13;
                const filled = (col === 1 && row >= 2) || (col === 2 && row >= 1) || (col === 3 && row >= 2);
                const red = (col === 1 && row === 3) || (col === 2 && row !== 2) || (col === 3 && row === 3);
                return (
                  <g key={`${col}-${row}`}>
                    <circle cx={cx} cy={cy} r="5.6" fill="none" stroke="#2563eb" strokeWidth="1.6" />
                    {filled ? <circle cx={cx} cy={cy} r="4.6" fill={red ? "url(#c4-red)" : "url(#c4-yel)"} /> : null}
                  </g>
                );
              }),
            )}
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "cop") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview home-preview-snake" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <rect x="0" y="46" width="120" height="32" rx="4" fill="#5c6570" />
            <rect x="8" y="18" width="22" height="28" rx="2" fill="#f4e7c8" />
            <rect x="36" y="8" width="18" height="38" rx="2" fill="#f7d7b0" />
            <circle cx="22" cy="40" r="7" fill="#2f6db5" />
            <rect x="16" y="46" width="12" height="14" rx="2" fill="#1d4e89" />
            <rect x="78" y="28" width="28" height="12" rx="3" fill="#fff8e8" />
            <circle cx="86" cy="48" r="6" fill="#f3c7a2" />
            <rect x="80" y="54" width="14" height="10" rx="2" fill="#d4533c" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "snake") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview home-preview-snake" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <defs>
              <linearGradient id="snake-body" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0f766e" />
                <stop offset="55%" stopColor="#14b8a6" />
                <stop offset="100%" stopColor="#5eead4" />
              </linearGradient>
            </defs>
            <path d="M18 52 C28 52 32 28 48 28 S72 52 86 40" fill="none" stroke="url(#snake-body)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="86" cy="40" r="7" fill="#2dd4bf" />
            <circle cx="88.5" cy="38" r="1.6" fill="#0f172a" />
            <circle cx="102" cy="28" r="4.2" fill="#fbbf24" />
            <circle cx="100.8" cy="26.8" r="1.3" fill="#fff7d6" opacity="0.85" />
            <circle cx="34" cy="58" r="2.2" fill="#f59e0b" opacity="0.7" />
            <circle cx="58" cy="62" r="1.8" fill="#fbbf24" opacity="0.55" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "wolf") {
    return (
      <div className="preview-row">
        <span className="wolf-preview tone-wolf">W</span>
        <span className="wolf-preview tone-seer">S</span>
        <span className="wolf-preview tone-witch">K</span>
        <span className="wolf-preview tone-villager">V</span>
      </div>
    );
  }
  if (kind === "roulette") {
    return (
      <div className="preview-row">
        <span className="roulette-preview" aria-hidden />
      </div>
    );
  }
  if (kind === "monty") {
    return (
      <div className="preview-row monty-home-preview" aria-hidden>
        <span>1</span>
        <span className="is-open">2</span>
        <span>3</span>
      </div>
    );
  }
  return (
    <div className="preview-row slots-home-preview">
      {SLOT_PREVIEW.map((sym) => (
        <span key={sym} className="slots-home-glyph" aria-hidden>
          <SlotGlyph sym={sym} />
        </span>
      ))}
    </div>
  );
}

function ArcadePreview({ kind }: { kind: "pac" | "iwanna" | "pvz" | "jelly" }) {
  if (kind === "jelly") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <defs>
              <linearGradient id="jl-wall" x1="0" x2="1">
                <stop offset="0" stopColor="#0f4f58" />
                <stop offset="1" stopColor="#0c3d45" />
              </linearGradient>
              <radialGradient id="jl-shine" cx="0.3" cy="0.25" r="0.8">
                <stop offset="0" stopColor="#fff" stopOpacity="0.75" />
                <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width="120" height="78" fill="#f4f6f5" />
            <rect x="6" width="14" height="78" fill="url(#jl-wall)" />
            <rect x="100" width="14" height="78" fill="url(#jl-wall)" />
            <rect x="26" y="4" width="68" height="70" rx="3" fill="#fff" stroke="#d9dfdf" />
            <rect x="30" y="52" width="38" height="18" rx="8" fill="#8a2be2" />
            <rect x="30" y="52" width="38" height="18" rx="8" fill="url(#jl-shine)" />
            <rect x="68" y="40" width="22" height="30" rx="8" fill="#0000ff" />
            <rect x="68" y="40" width="22" height="30" rx="8" fill="url(#jl-shine)" />
            <rect x="34" y="34" width="34" height="18" rx="8" fill="#ff0000" />
            <rect x="34" y="34" width="34" height="18" rx="8" fill="url(#jl-shine)" />
            <rect x="50" y="14" width="20" height="20" rx="8" fill="#ffd700" />
            <rect x="50" y="14" width="20" height="20" rx="8" fill="url(#jl-shine)" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "pac") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <rect width="120" height="78" fill="#000" />
            <path d="M8 10 H112 V68 H8 Z M18 18 H40 V30 H18 Z M80 18 H102 V30 H80 Z M46 40 H74 V52 H46 Z M18 50 H36 V60 H18 Z M84 50 H102 V60 H84 Z" fill="none" stroke="#1F8A70" strokeWidth="2" />
            <rect x="28" y="34" width="14" height="14" rx="4" fill="#FF8A3D" />
            <path d="M35 41 L43 37 L43 45 Z" fill="#000" />
            <circle cx="70" cy="28" r="6" fill="#7C5CFF" />
            <circle cx="88" cy="40" r="6" fill="#FF6B4A" />
            <circle cx="64" cy="56" r="6" fill="#F2C14E" />
            <rect x="16" y="36" width="2" height="2" fill="#FFB897" />
            <rect x="22" y="36" width="2" height="2" fill="#FFB897" />
          </svg>
        </div>
      </div>
    );
  }
  if (kind === "pvz") {
    return (
      <div className="preview-row preview-scene-row">
        <div className="home-preview" aria-hidden>
          <svg viewBox="0 0 120 78" className="home-preview-svg">
            <rect width="120" height="78" fill="#B7E6FA" />
            <rect y="46" width="120" height="16" fill="#8DDE62" />
            <rect y="62" width="120" height="16" fill="#6FCB4A" />
            <circle cx="18" cy="16" r="7" fill="#F2C230" />
            <circle cx="34" cy="36" r="4" fill="#F2C230" />
            <circle cx="46" cy="36" r="4" fill="#F2C230" />
            <circle cx="40" cy="30" r="4" fill="#F2C230" />
            <circle cx="40" cy="46" r="4" fill="#F2C230" />
            <circle cx="40" cy="38" r="4" fill="#7A4A12" />
            <rect x="38" y="46" width="4" height="10" fill="#2F8A32" />
            <circle cx="66" cy="40" r="7" fill="#1E6B28" />
            <circle cx="65" cy="39" r="5" fill="#3CB44A" />
            <circle cx="73" cy="39" r="3" fill="#1E6B28" />
            <circle cx="75" cy="39" r="1.3" fill="#102010" />
            <rect x="64" y="46" width="3" height="8" fill="#2F8A32" />
            <circle cx="100" cy="36" r="8" fill="#B6E39A" />
            <circle cx="97" cy="35" r="1.2" fill="#3A2A22" />
            <circle cx="102" cy="35" r="1.2" fill="#3A2A22" />
            <ellipse cx="99" cy="50" rx="7" ry="8" fill="#A56A42" />
            <ellipse cx="90" cy="48" rx="2.2" ry="6" fill="#B6E39A" />
          </svg>
        </div>
      </div>
    );
  }
  return (
    <div className="preview-row preview-scene-row">
      <div className="home-preview" aria-hidden>
        <svg viewBox="0 0 120 78" className="home-preview-svg">
          <rect width="120" height="78" fill="#0B1026" />
          <circle cx="96" cy="16" r="8" fill="#F4E7B0" />
          <rect x="0" y="58" width="120" height="20" fill="#3A6B2E" />
          <rect x="0" y="58" width="120" height="4" fill="#7DDE55" />
          <polygon points="18,58 22,46 26,58" fill="#ddd" />
          <polygon points="30,58 34,44 38,58" fill="#eee" />
          <polygon points="70,58 74,48 78,58" fill="#ddd" />
          <rect x="46" y="40" width="8" height="18" fill="#6B4124" />
          <rect x="44" y="40" width="12" height="6" fill="#3DDC5A" />
          <rect x="40" y="36" width="6" height="10" fill="#D42020" />
          <rect x="46" y="28" width="8" height="8" fill="#2F5BD6" />
          <rect x="46" y="24" width="8" height="5" fill="#6B3A1F" />
          <circle cx="88" cy="30" r="6" fill="#E02020" />
        </svg>
      </div>
    </div>
  );
}

const FEATURED_PATHS = ["/play/davinci"];
const FEATURED_ARCADE = ["JELLY", "IGONNA"];

function FeatTag({ on }: { on?: boolean }) {
  return on ? <span className="feat-tag">Featured</span> : null;
}

function Pro2048Tile({ n, featured }: { n: string; featured?: boolean }) {
  return (
    <a className={`game-card${featured ? " featured" : ""}`} href="https://2048pro.figma.site" target="_blank" rel="noopener noreferrer">
      <FeatTag on={featured} />
      <div>
        <div className="idx">{n} / 2048</div>
        <h2>2048 Pro</h2>
        <p>A 2048 puzzle on 2048pro.figma.site. Slide tiles and merge matching numbers.</p>
        <div className="preview-row preview-2048" aria-hidden>
          <span className="t2">2</span>
          <span className="t4">4</span>
          <span className="t8">8</span>
          <span className="t16">16</span>
        </div>
      </div>
      <div className="enter">Open →</div>
    </a>
  );
}

function num(n: number) {
  return String(n).padStart(2, "0");
}

function GameTile({ game, n, featured }: { game: CatalogGame; n: string; featured?: boolean }) {
  return (
    <Link to={game.to} className={`game-card${featured ? " featured" : ""}`}>
      <FeatTag on={featured} />
      <div>
        <div className="idx">
          {n} / {game.code}
        </div>
        <h2>{game.name}</h2>
        <p>{game.blurb}</p>
        <Preview kind={game.preview} />
      </div>
      <div className="enter">Open →</div>
    </Link>
  );
}

function ArcadeTile({
  game,
  n,
  featured,
}: {
  game: (typeof ARCADE)[number];
  n: string;
  featured?: boolean;
}) {
  return (
    <Link to={game.href} className={`game-card${featured ? " featured" : ""}`}>
      <FeatTag on={featured} />
      <div>
        <div className="idx">
          {n} / {game.code}
        </div>
        <h2>{game.name}</h2>
        <p>{game.blurb}</p>
        <ArcadePreview kind={game.preview} />
      </div>
      <div className="enter">Open →</div>
    </Link>
  );
}

export function Home() {
  let seq = 0;
  const next = () => num(++seq);
  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>Play on a quiet table.</h1>
          <p className="lede">
            Every game is open in one list. Sign in to invite someone, or practice vs CPU.
          </p>
        </div>
        <div className="hero-stage" aria-hidden>
          <FlipFace card={{ id: "h1", kind: "number", value: 12 }} />
          <MahjongTile hide={false} tile={{ color: "white", value: "joker", revealed: true }} />
          <UnoFace card={{ id: "h3", color: "black", kind: "wild4" }} />
        </div>
      </section>
      <section className="game-section" aria-label="Featured">
        <div className="cat-head">
          <span className="kicker">Featured</span>
          <span className="cat-note">Our headline picks. Start here.</span>
        </div>
        <div className="game-grid">
          {ARCADE.filter((g) => g.code === "JELLY").map((g) => (
            <ArcadeTile key={g.code} game={g} n={next()} featured />
          ))}
          {CATALOG.filter((g) => FEATURED_PATHS.includes(g.to)).map((g) => (
            <GameTile key={g.code} game={g} n={next()} featured />
          ))}
          <Pro2048Tile n={next()} featured />
          {ARCADE.filter((g) => FEATURED_ARCADE.includes(g.code) && g.code !== "JELLY").map((g) => (
            <ArcadeTile key={g.code} game={g} n={next()} featured />
          ))}
        </div>
      </section>
      {CATEGORIES.filter((cat) => CATALOG.some((g) => categoryOf(g) === cat.id && !FEATURED_PATHS.includes(g.to)) || cat.id === "action").map((cat) => (
        <section className="game-section" key={cat.id} aria-label={cat.label}>
          <div className="cat-head">
            <span className="kicker">{cat.label}</span>
            <span className="cat-note">{cat.note}</span>
          </div>
          <div className="game-grid">
            {CATALOG.filter((g) => categoryOf(g) === cat.id && !FEATURED_PATHS.includes(g.to)).map((g) => (
              <GameTile key={g.code} game={g} n={next()} />
            ))}
            {cat.id === "action"
              ? ARCADE.filter((g) => !FEATURED_ARCADE.includes(g.code)).map((g) => (
                  <ArcadeTile key={g.code} game={g} n={next()} />
                ))
              : null}
          </div>
        </section>
      ))}
      <p className="section-note">Sign in to invite someone, or practice vs CPU.</p>
    </div>
  );
}
