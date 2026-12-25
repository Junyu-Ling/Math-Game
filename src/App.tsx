import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { LobbyProvider } from "./context/LobbyContext";
import { RuleProvider } from "./components/RuleSession";
import { Shell } from "./components/Shell";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { AuthCallback } from "./pages/AuthCallback";
import { Register } from "./pages/Register";
import { Account } from "./pages/Account";
import { DaVinciPage } from "./games/davinci/DaVinciPage";
import { Flip7Page } from "./games/flip7/Flip7Page";
import { BlackjackPage } from "./games/blackjack/BlackjackPage";
// Deferred — Make 24
// import { Math24Page } from "./games/math24/Math24Page";
import { HoldemPage } from "./games/holdem/HoldemPage";
import { UnoPage } from "./games/uno/UnoPage";
import { EcardPage } from "./games/ecard/EcardPage";
import { GomokuPage } from "./games/gomoku/GomokuPage";
import { TttPage } from "./games/ttt/TttPage";
import { C4Page } from "./games/c4/C4Page";
import { SnakePage } from "./games/snake/SnakePage";
// Deferred — Cop & Thief
// import { CopPage } from "./games/cop/CopPage";
import { RoulettePage } from "./games/roulette/RoulettePage";
import { SlotsPage } from "./games/slots/SlotsPage";
import { MontyPage } from "./games/monty/MontyPage";
import { ArcadePage } from "./pages/ArcadePage";
// Three.js is heavy; only load it when someone opens Jelly Stack.
const JellyPage = lazy(() => import("./games/jelly/JellyPage").then((m) => ({ default: m.JellyPage })));
// Deferred — Flying Chess
// import { LudoPage } from "./games/ludo/LudoPage";
// Deferred: Animal Chess / Army Chess
// import { AnimalPage } from "./games/animal/AnimalPage";
// import { ArmyPage } from "./games/army/ArmyPage";
import { isPathOpen } from "./lib/weeks";

function WeekGate({ path, children }: { path: string; children: ReactNode }) {
  if (!isPathOpen(path)) return <Navigate to="/" replace />;
  return children;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <LobbyProvider>
        <RuleProvider>
        <Shell>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/auth/callback" element={<AuthCallback />} />
            <Route path="/register" element={<Register />} />
            <Route path="/account" element={<Account />} />
            <Route path="/play/davinci" element={<WeekGate path="/play/davinci"><DaVinciPage /></WeekGate>} />
            <Route path="/play/flip7" element={<WeekGate path="/play/flip7"><Flip7Page /></WeekGate>} />
            <Route path="/play/blackjack" element={<WeekGate path="/play/blackjack"><BlackjackPage /></WeekGate>} />
            {/* Deferred — Make 24: /play/24 */}
            <Route path="/play/holdem" element={<WeekGate path="/play/holdem"><HoldemPage /></WeekGate>} />
            <Route path="/play/uno" element={<WeekGate path="/play/uno"><UnoPage /></WeekGate>} />
            <Route path="/play/halli" element={<Navigate to="/" replace />} />
            <Route path="/play/ecard" element={<WeekGate path="/play/ecard"><EcardPage /></WeekGate>} />
            <Route path="/play/gomoku" element={<WeekGate path="/play/gomoku"><GomokuPage /></WeekGate>} />
            <Route path="/play/ttt" element={<WeekGate path="/play/ttt"><TttPage /></WeekGate>} />
            <Route path="/play/c4" element={<WeekGate path="/play/c4"><C4Page /></WeekGate>} />
            <Route path="/play/snake" element={<WeekGate path="/play/snake"><SnakePage /></WeekGate>} />
            {/* Deferred — Cop & Thief: /play/cop */}
            <Route path="/play/cop" element={<Navigate to="/" replace />} />
            <Route path="/play/werewolf" element={<Navigate to="/" replace />} />
            <Route path="/play/roulette" element={<WeekGate path="/play/roulette"><RoulettePage /></WeekGate>} />
            <Route path="/play/slots" element={<WeekGate path="/play/slots"><SlotsPage /></WeekGate>} />
            <Route path="/play/monty" element={<WeekGate path="/play/monty"><MontyPage /></WeekGate>} />
            {/* Deferred — Super Mario Bros.: /play/mario */}
            <Route path="/play/mario" element={<Navigate to="/" replace />} />
            <Route path="/play/dotdash" element={<ArcadePage src="/arcade/pacman.html" title="Dot Dash" />} />
            <Route path="/play/pacman" element={<Navigate to="/play/dotdash" replace />} />
            <Route path="/play/igonna" element={<ArcadePage src="/arcade/iwanna.html" title="I Gonna" />} />
            <Route path="/play/needlehop" element={<Navigate to="/play/igonna" replace />} />
            <Route path="/play/iwanna" element={<Navigate to="/play/igonna" replace />} />
            <Route path="/play/lawn" element={<ArcadePage src="/arcade/lawn.html" title="Lawn Guard" />} />
            <Route
              path="/play/jelly"
              element={
                <Suspense fallback={<div className="arcade-frame" />}>
                  <JellyPage />
                </Suspense>
              }
            />
            <Route path="/play/pvz" element={<Navigate to="/play/lawn" replace />} />
            {/* Deferred — Flying Chess: /play/ludo */}
            {/* Deferred: /play/animal, /play/army */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Shell>
        </RuleProvider>
        </LobbyProvider>
      </BrowserRouter>
    </AuthProvider>
  );
}
