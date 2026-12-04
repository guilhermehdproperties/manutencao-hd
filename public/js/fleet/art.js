// Ilustrações usadas enquanto um veículo não tem fotografias.
import { raw } from './core.js';
let artSeq = 0;
const PAINT = {
  white: { body: "#f6f8fa", line: "#c2cbd5" },
  grey:  { body: "#a3acb6", line: "#7b8691" },
  blue:  { body: "#3566ad", line: "#244c86" },
};
const SHAPES = {
  van: {
    body: "M30 144 L28 64 Q28 46 46 46 L190 46 Q202 46 209 54 L238 88 Q242 92 250 93 L282 98 Q298 101 298 116 L298 138 Q298 144 292 144 Z",
    glass: ["M158 54 L192 54 Q199 54 204 60 L228 88 L158 88 Z"],
    seams: ["M152 50 L152 140", "M100 50 L100 140"],
    handles: [[160, 98], [104, 98]],
    mirror: "M226 86 L238 84 L240 93 L228 95 Z",
    head: "M282 102 L296 106 L296 113 L283 110 Z",
    tail: "M27 66 h6 v22 h-6 Z",
    strip: [34, 118, 262, 9],
    bumpers: [[284, 124, 16, 18], [24, 126, 12, 16]],
    wheels: [[84, 140, 20], [246, 140, 20]], bottom: 144,
    decal: "translate(44 64)",
  },
  bigvan: {
    body: "M22 144 L22 42 Q22 26 38 26 L210 26 Q224 26 231 36 L262 86 Q266 92 274 93 L288 96 Q300 99 300 114 L300 138 Q300 144 294 144 Z",
    glass: ["M200 36 L218 36 Q226 36 230 43 L256 86 L200 86 Z"],
    seams: ["M194 30 L194 140", "M130 30 L130 140"],
    handles: [[198, 98], [134, 98]],
    mirror: "M252 86 L264 84 L266 94 L254 96 Z",
    head: "M286 100 L298 104 L298 112 L287 109 Z",
    tail: "M21 50 h6 v30 h-6 Z",
    strip: [28, 120, 270, 8],
    bumpers: [[286, 124, 16, 18], [18, 126, 12, 16]],
    wheels: [[72, 140, 21], [252, 140, 21]], bottom: 144,
    decal: "translate(40 54) scale(1.25)",
  },
  hatch: {
    body: "M40 142 Q30 142 30 133 L31 112 Q32 98 46 94 L90 86 L122 60 Q130 53 142 53 L196 53 Q210 53 220 62 L246 86 L280 93 Q298 97 298 112 L298 134 Q298 142 290 142 Z",
    glass: ["M104 86 L126 66 Q132 60 142 60 L162 60 L162 86 Z", "M168 60 L196 60 Q206 60 214 67 L234 86 L168 86 Z"],
    seams: ["M165 88 L165 132", "M106 88 Q100 110 104 132"],
    handles: [[170, 96], [110, 96]],
    mirror: "M232 84 L243 81 L245 89 L234 92 Z",
    head: "M280 99 L296 103 L296 109 L282 107 Z",
    tail: "M31 104 L42 101 L42 111 L31 114 Z",
    strip: [44, 128, 236, 6],
    bumpers: [[284, 126, 14, 6]],
    wheels: [[88, 139, 19], [242, 139, 19]], bottom: 142,
  },
};
const BGS = [["#e4f3fa", "#fbfdfe"], ["#eef2f6", "#fbfcfd"], ["#f7f1e3", "#fdfcf8"]];
function svgArt(art, { bg = 0, flip = false, view = "0 0 320 180" } = {}) {
  const s = SHAPES[art.kind], p = PAINT[art.color], n = ++artSeq;
  const [b0, b1] = BGS[bg];
  const wheel = ([cx, cy, r]) => {
    const R = r + 5;
    return `<path d="M${cx - R} ${s.bottom} L${cx - R} ${cy} A${R} ${R} 0 0 1 ${cx + R} ${cy} L${cx + R} ${s.bottom} Z" fill="#262d36"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#1c2229"/><circle cx="${cx}" cy="${cy}" r="${r * .56}" fill="#cfd5dc"/>
      <circle cx="${cx}" cy="${cy}" r="${r * .56 - 3}" fill="none" stroke="#aab3bd" stroke-width="1.5"/><circle cx="${cx}" cy="${cy}" r="${r * .18}" fill="#7f8994"/>`;
  };
  const decal = art.decal && art.color === "white" && !flip && s.decal ? `<g transform="${s.decal}">
      <path d="M0 30 L18 0 H27 L9 30Z" fill="#3cb8e0"/><path d="M14 30 L32 0 H39 L46 11 V30 H39 V17 L34 9 L22 30Z" fill="#8a929c"/>
      <text x="52" y="17" font-family="Inter,Arial,sans-serif" font-weight="700" font-size="16" fill="#3cb8e0">HD</text>
      <text x="52" y="29" font-family="Inter,Arial,sans-serif" font-weight="600" font-size="6.4" letter-spacing=".6" fill="#5b6470">PROPERTIES</text></g>` : "";
  return `<svg viewBox="${view}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Sem fotografia" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="sky${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${b0}"/><stop offset="1" stop-color="${b1}"/></linearGradient>
      <linearGradient id="shd${n}" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#1a2433" stop-opacity="0"/><stop offset="1" stop-color="#1a2433" stop-opacity=".13"/></linearGradient>
      <linearGradient id="gl${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#43546a"/><stop offset="1" stop-color="#1e2834"/></linearGradient>
    </defs>
    <rect x="-200" y="-200" width="720" height="580" fill="url(#sky${n})"/>
    <rect x="-200" y="152" width="720" height="200" fill="#1a2433" fill-opacity=".035"/>
    <ellipse cx="164" cy="158" rx="150" ry="9" fill="#1a2433" fill-opacity=".07"/>
    <ellipse cx="164" cy="158" rx="132" ry="5" fill="#1a2433" fill-opacity=".16"/>
    <g${flip ? ' transform="translate(328 0) scale(-1 1)"' : ""}>
      <path d="${s.body}" fill="${p.body}" stroke="${p.line}" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="${s.body}" fill="url(#shd${n})"/>
      <rect x="${s.strip[0]}" y="${s.strip[1]}" width="${s.strip[2]}" height="${s.strip[3]}" rx="2" fill="#3a434e" fill-opacity=".88"/>
      ${s.glass.map(g => `<path d="${g}" fill="url(#gl${n})"/>`).join("")}
      ${s.seams.map(g => `<path d="${g}" stroke="${p.line}" stroke-width="1.4" fill="none"/>`).join("")}
      ${s.handles.map(([x, y]) => `<rect x="${x}" y="${y}" width="11" height="3.5" rx="1.75" fill="${p.line}"/>`).join("")}
      <path d="${s.mirror}" fill="#3a434e"/>
      <path d="${s.head}" fill="#fff6d8" stroke="${p.line}" stroke-width="1"/>
      <path d="${s.tail}" fill="#d64541"/>
      ${s.bumpers.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#3a434e"/>`).join("")}
      ${decal}
      ${s.wheels.map(wheel).join("")}
    </g>
  </svg>`;
}

const KIND = { ligeiro_mercadorias: 'van', pesado: 'bigvan' };
// Desenho genérico conforme a categoria (carrinha, camião ou ligeiro).
export function vehicleArt(v, opts) {
  return raw(svgArt({ kind: KIND[v.category] || 'hatch', color: 'white', decal: true }, opts));
}
