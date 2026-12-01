// Illustrated footer, the evening counterpart of the hero scene. The footer content sits over its ground. A skyline whose buildings
// rise and fall like the bars of a chart, one of them the Hosptic building in brand red, with the
// pulse line from the logo running across the ground. It says what Hosptic does (healthcare data,
// read as a chart) in the same warm sunset palette as the hero. Drawn in SVG so it stays sharp at
// every size. Decorative only.

const GROUND = 392;
const SPACING = 118;
const WIDTH = 82;
// Building heights read as a chart: an uneven climb to one peak, then a settle.
const HEIGHTS = [64, 88, 76, 112, 98, 140, 128, 196, 150, 122, 136, 100, 84];
const HOSPITAL = 7;

function Windows({ x, top, w, h, seed }) {
  const cols = Math.floor((w - 16) / 19);
  const rows = Math.floor((h - 26) / 24);
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lit = (r * 3 + c * 5 + seed) % 4 !== 0;
      out.push(
        <rect key={`${r}-${c}`} x={x + 10 + c * 19} y={top + 18 + r * 24} width="13" height="14" rx="1.5" fill={lit ? "#ffe3b8" : "#e8c3b4"} opacity={lit ? 0.95 : 0.7} />,
      );
    }
  }
  return <g>{out}</g>;
}

function Building({ i, h }) {
  const x = 70 + i * SPACING;
  const top = GROUND - h;
  const hospital = i === HOSPITAL;
  return (
    <g>
      <rect x={x} y={top} width={WIDTH} height={h} fill={hospital ? "url(#fs-brand)" : "url(#fs-facade)"} />
      <rect x={x + WIDTH - 12} y={top} width="12" height={h} fill={hospital ? "#a93a52" : "url(#fs-side)"} opacity={hospital ? 0.6 : 1} />
      <rect x={x - 4} y={top - 7} width={WIDTH + 8} height="9" rx="2" fill={hospital ? "#e0728a" : "#f6e4d9"} />
      <Windows x={x} top={top} w={WIDTH - 12} h={h} seed={i} />
      {i % 3 === 1 && <rect x={x + WIDTH / 2 - 1} y={top - 30} width="2.5" height="24" fill="#c9a597" />}
      {hospital && (
        <g transform={`translate(${x + WIDTH / 2} ${top - 40})`}>
          <rect x="-38" y="-26" width="76" height="52" rx="10" fill="#fff" />
          <image href="/brand/hosptic-logo-768.png" x="-30" y="-20" width="60" height="40" />
        </g>
      )}
    </g>
  );
}

function Tree({ x, y, s = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-5" y="-6" width="10" height="64" rx="4" fill="#5b4a3c" />
      <circle cx="0" cy="-54" r="52" fill="#66703f" />
      <circle cx="-38" cy="-26" r="36" fill="#66703f" />
      <circle cx="36" cy="-30" r="40" fill="#66703f" />
      <circle cx="20" cy="-70" r="32" fill="#a9a35c" opacity="0.5" />
    </g>
  );
}

export default function FooterScene({ className = "" }) {
  return (
    <svg className={className} viewBox="0 120 1600 430" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="fs-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.28" stopColor="#fdeee6" />
          <stop offset="0.62" stopColor="#f9d6b9" />
          <stop offset="1" stopColor="#ffd8a3" />
        </linearGradient>
        <radialGradient id="fs-sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff6e2" />
          <stop offset="0.35" stopColor="#ffe3a8" stopOpacity="0.85" />
          <stop offset="1" stopColor="#ffcf8a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fs-facade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f7e9df" />
          <stop offset="1" stopColor="#e6cbbd" />
        </linearGradient>
        <linearGradient id="fs-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#d9b4a5" />
          <stop offset="1" stopColor="#c99d8f" />
        </linearGradient>
        <linearGradient id="fs-brand" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d65a76" />
          <stop offset="1" stopColor="#c2475f" />
        </linearGradient>
        <linearGradient id="fs-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="fs-lawn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a9a565" />
          <stop offset="1" stopColor="#6f7444" />
        </linearGradient>
      </defs>

      <rect width="1600" height="560" fill="url(#fs-sky)" />
      <circle cx="760" cy="318" r="260" fill="url(#fs-sun)" />
      <circle cx="760" cy="318" r="42" fill="#fff4dc" opacity="0.95" />

      <path d="M0 316 C 180 290, 330 298, 520 310 S 860 288, 1040 306 S 1380 284, 1600 300 V 560 H 0 Z" fill="#e9b8a5" opacity="0.75" />
      <path d="M0 350 C 220 326, 420 340, 640 346 S 1000 330, 1220 344 S 1480 334, 1600 340 V 560 H 0 Z" fill="#d9a18f" opacity="0.8" />

      <rect x="0" y="118" width="1600" height="120" fill="url(#fs-fade)" />
      <ellipse cx="800" cy={GROUND + 2} rx="760" ry="10" fill="#7d5d52" opacity="0.16" />
      {HEIGHTS.map((h, i) => <Building key={i} i={i} h={h} />)}

      <path d={`M0 ${GROUND} C 300 ${GROUND - 10}, 700 ${GROUND - 6}, 1000 ${GROUND - 2} S 1400 ${GROUND - 10}, 1600 ${GROUND - 4} V 560 H 0 Z`} fill="url(#fs-lawn)" />
      <Tree x={22} y={414} s={0.7} />
      <Tree x={1578} y={420} s={0.75} />
      <g fill="#5f6a3b">
        <ellipse cx="330" cy="400" rx="38" ry="12" />
        <ellipse cx="1090" cy="402" rx="44" ry="12" />
      </g>

      {/* The pulse from the Hosptic mark, drawn along the ground. */}
      <path
        d="M -20 420 L 410 420 L 436 406 L 462 420 L 560 420 L 596 374 L 636 446 L 668 420 L 780 420 L 806 410 L 832 420 L 1620 420"
        fill="none"
        stroke="#c2475f"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
