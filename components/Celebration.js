"use client";

import { useEffect, useState } from "react";
import { takeCelebration } from "@/lib/celebrate";

const COLORS = ["#ff6082", "#d94365", "#ff7596", "#ffc2cf", "#252a34"];
const PIECES = 44;

// Deterministic spread so the burst looks even and never differs between renders.
function pieces() {
  return Array.from({ length: PIECES }, (_, i) => {
    const angle = (i / PIECES) * Math.PI * 2 + (i % 3) * 0.11;
    const distance = 140 + ((i * 53) % 150);
    return {
      id: i,
      x: Math.round(Math.cos(angle) * distance),
      y: Math.round(Math.sin(angle) * distance * 0.8 - 60),
      rot: (i * 47) % 360,
      delay: (i % 6) * 25,
      color: COLORS[i % COLORS.length],
      wide: i % 2 === 0,
    };
  });
}

// Plays once after a sign-in or sign-up. Nothing is shown for people who prefer reduced motion,
// and a returning session that was already signed in never triggers it.
export default function Celebration() {
  const [kind, setKind] = useState(null);

  useEffect(() => {
    const found = takeCelebration();
    if (!found) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    setKind(found);
    const timer = setTimeout(() => setKind(null), 2400);
    return () => clearTimeout(timer);
  }, []);

  if (!kind) return null;
  return (
    <div className="celebrate" aria-hidden="true">
      {pieces().map((p) => (
        <span
          key={p.id}
          className={`celebrate-piece${p.wide ? " wide" : ""}`}
          style={{ "--x": `${p.x}px`, "--y": `${p.y}px`, "--r": `${p.rot}deg`, background: p.color, animationDelay: `${p.delay}ms` }}
        />
      ))}
    </div>
  );
}
