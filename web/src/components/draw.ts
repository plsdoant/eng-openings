/* Every drawing on the site, as SVG markup made from our own numbers only.
   Colours are CSS variables, so dark mode needs nothing here.

   Packages have no fixed size: the SVG is 100% by 100% of the label's box, and
   `at()` hangs a part from any corner, so nothing has to be measured. */

/** 0 to 1, the same every time for the same id and purpose. */
export const seed = (id: string, salt = ""): number => {
  let h = 2166136261;
  for (const c of id + salt) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
const at = (x: string | number, y: string | number, inner: string) => `<svg x="${x}" y="${y}" width="1" height="1" overflow="visible">${inner}</svg>`;
const v = (n: string) => `fill="var(--${n})"`;

/** Shadow, then the two sides of the box you can see from above. */
const solid = (side: string, d: number, r = 0) =>
  `<rect x="${d + 4}" y="${d + 5}" width="100%" height="100%" rx="${r}" ${v("shade")}/>` +
  `<rect x="${d}" y="${d}" width="100%" height="100%" rx="${r}" ${v(side)}/>` +
  (r ? "" : at("100%", 0, `<path d="M0 0L${d} ${d}H0Z" ${v(side)}/>`) + at(0, "100%", `<path d="M0 0L${d} ${d}V0Z" ${v(side)}/>`));
const top = (c: string, r = 0) => `<rect width="100%" height="100%" rx="${r}" ${v(c)}/>`;
/** Tape along the seam. Yellow means new. */
const seam = (fresh: boolean, dy: number, line: string, w = 14) =>
  `<svg y="50%" width="100%" height="1" overflow="visible"><rect y="-.7" width="100%" height="1.4" ${v(line)}/><rect y="${-w / 2 + dy}" width="100%" height="${w}" ${v(fresh ? "yellow" : "tape")}/></svg>`;

interface Look {
  fresh: boolean;
  dy: number;
}
const KINDS: Record<string, (o: Look) => string> = {
  // Mechanical: an ordinary carton, taped along the seam, with its up arrows.
  mechanical: (o) =>
    solid("kraft-side", 5) + top("kraft") + seam(o.fresh, o.dy, "kraft-line") +
    at(0, "50%", `<path d="M10 ${-11}v-10M6.5 ${-17.5}L10 -21.5l3.500 4M19 -11v-10M15.500 -17.500L19 -21.500l3.500 4M6.500 -8.500h16" fill="none" stroke="var(--kraft-print)" stroke-width="1.6"/>`),
  // Design: a drawing tube with a plastic cap at each end.
  design: (o) =>
    `<rect x="6" y="8" width="100%" height="100%" ${v("shade")}/>` + top("tube") +
    `<rect width="100%" height="16%" ${v("tube-light")}/><rect y="70%" width="100%" height="30%" ${v("tube-dark")}/><rect y="90%" width="100%" height="10%" ${v("tube-deep")}/>` +
    (o.fresh ? `<rect x="17" width="9" height="100%" ${v("yellow")}/>` : "") +
    [["0", -3], ["100%", -9]].map(([x, dx]) =>
      `<svg x="${x}" width="12" height="100%" overflow="visible"><rect x="${dx}" y="-3" width="12" style="height:calc(100% + 7px)" ${v("cap")}/><rect x="${dx}" y="12%" width="12" height="12%" ${v("cap-light")}/></svg>`).join(""),
  // Manufacturing: the plastic tote parts travel in around a plant.
  manufacturing: (o) =>
    solid("tote-side", 5, 5) + top("tote", 5) +
    `<svg x="5" y="5" width="100%" height="100%" overflow="visible"><rect width="100%" height="100%" rx="3" ${v("tote-in")} style="width:calc(100% - 10px);height:calc(100% - 10px)"/></svg>` +
    (o.fresh ? seam(true, o.dy, "tote-side", 12) : "") +
    at(0, "50%", `<rect x="10" y="-11" width="9" height="22" rx="4.500" ${v("tote-side")}/>`),
  // Quality and test: the hard case a gauge comes in.
  quality_test: (o) =>
    solid("case-side", 5, 3) + top("case", 3) +
    `<svg y="50%" width="100%" height="1" overflow="visible"><rect y="-1" width="100%" height="2" ${v("case-side")}/></svg>` +
    (o.fresh ? seam(true, o.dy, "case-side", 12) : "") +
    at("100%", "50%", `<path d="M4 -12h7v24h-7" fill="none" stroke="var(--case-side)" stroke-width="4"/>`) +
    at(0, "50%", `<rect x="9" y="-19" width="12" height="9" rx="1" ${v("case-side")}/><rect x="9" y="10" width="12" height="9" rx="1" ${v("case-side")}/>`),
  // General: a parcel in brown paper, its end folded in.
  general: (o) =>
    solid("paper-side", 4) + top("paper") + seam(o.fresh, o.dy, "paper-line", 12) +
    `<svg width="26" height="100%" overflow="visible" viewBox="0 0 26 100" preserveAspectRatio="none"><path d="M0 0L22 34V66L0 100" fill="var(--paper-fold)" stroke="var(--paper-line)" stroke-width="1.200" vector-effect="non-scaling-stroke"/></svg>`,
};

// Hardware and robotics: the pink bag that keeps static off electronics.
KINDS.hardware_robotics = (o) =>
  `<rect x="4" y="5" width="100%" height="100%" ${v("shade")}/>` + top("bag") + `<rect y="82%" width="100%" height="18%" ${v("bag-dark")}/>` +
  [["0", 0, 7], ["100%", -5, 5]].map(([x, dx, w]) => `<svg x="${x}" width="1" height="100%" overflow="visible"><rect x="${dx}" width="${w}" height="100%" ${v("bag-seal")}/></svg>`).join("") +
  `<svg width="1" height="100%" overflow="visible"><path d="M0 0" /><rect x="13" width="2.500" height="100%" ${v("bag-line")}/><rect x="18" width="2.500" height="100%" ${v("bag-line")}/></svg>` + (o.fresh ? seam(true, o.dy, "bag-dark", 12) : "");
// Aerospace and vehicle: a slatted wooden crate.
KINDS.aerospace_vehicle = (o) =>
  solid("pine-side", 6) + top("pine") + ["25%", "50%", "75%"].map((y) => `<rect y="${y}" width="100%" height="2" ${v("pine-gap")}/>`).join("") + (o.fresh ? seam(true, o.dy, "pine-gap", 12) : "") +
  [["0", 5], ["100%", -11]].map(([x, dx], i) => `<svg x="${x}" width="1" height="100%" overflow="visible"><rect x="${i ? dx : 0}" width="${i ? 11 : 16}" height="100%" ${v("pine-end")}/><rect x="${i ? dx : 16}" width="1.200" height="100%" ${v("pine-gap")}/></svg>`).join("");
// Materials: a bundle of bar stock, its ends uneven.
KINDS.materials = (o) => {
  let s = "";
  for (let i = 0; i < 5; i++) {
    const a = [2, -4, 1, -6, 0][i], b = [-3, 5, 0, 7, -2][i];
    const long = `style="width:calc(100% + ${b - a}px)"`;
    s += `<svg x="${a}" y="${i * 20}%" width="100%" height="20%" overflow="visible"><rect x="4" y="5" width="100%" height="100%" ${v("shade")}/></svg>`;
    s += `<svg x="${a}" y="${i * 20}%" width="100%" height="20%" overflow="visible"><rect ${long} height="100%" ${v("bar")}/><rect ${long} height="28%" ${v("bar-light")}/><rect ${long} y="74%" height="26%" ${v("bar-dark")}/></svg>`;
  }
  return s + (o.fresh ? `<rect x="15" width="9" height="100%" ${v("yellow")}/>` : "");
};

/** Blue strapping: a company you prefer. */
const strap = () =>
  [["0", 26], ["100%", -9]].map(([x, dx]) =>
    `<svg x="${x}" y="-1" width="1" height="100%" overflow="visible"><rect x="${dx}" width="5" height="100%" ${v("strap")}/><rect x="${dx}" y="100%" width="5" height="6" ${v("strap-dark")}/></svg>`).join("");

/** The package under a job's label. */
export function pack(id: string, kind: string, fresh = false, preferred = false): string {
  const lean = (seed(id, "lean") - 0.5) * 1.1;
  const dy = Math.round((seed(id, "tape") - 0.5) * 5);
  return `<svg class="pack" aria-hidden="true" focusable="false" width="100%" height="100%" overflow="visible" style="--lean:${lean.toFixed(2)}deg">` +
    (KINDS[kind] || KINDS.general)({ fresh, dy }) + (preferred ? strap() : "") + `</svg>`;
}

/** The same packages at 34 by 16, for the filter, the bin and Companies. */
const SMALL: Record<string, string> = {
  mechanical: `<rect x="1" y="2" width="30" height="13" ${v("kraft-side")}/><rect width="30" height="13" ${v("kraft")}/><rect y="5" width="30" height="3" ${v("tape")}/>`,
  design: `<rect x="1" y="3" width="32" height="8" ${v("tube")}/><rect x="1" y="8" width="32" height="3" ${v("tube-dark")}/><rect y="2" width="4" height="10" ${v("cap")}/><rect x="30" y="2" width="4" height="10" ${v("cap")}/>`,
  manufacturing: `<rect x="1" y="2" width="30" height="13" rx="2.500" ${v("tote-side")}/><rect width="30" height="13" rx="2.500" ${v("tote")}/><rect x="2.500" y="2.500" width="25" height="8" rx="1" ${v("tote-in")}/>`,
  quality_test: `<rect x="1" y="2" width="30" height="13" rx="1" ${v("case-side")}/><rect width="30" height="13" rx="1" ${v("case")}/><path d="M0 6.500h30" stroke="var(--case-side)"/><rect x="6" y="4.500" width="4" height="4" ${v("case-side")}/><rect x="20" y="4.500" width="4" height="4" ${v("case-side")}/>`,
  general: `<rect x="1" y="2" width="30" height="13" ${v("paper-side")}/><rect width="30" height="13" ${v("paper")}/><path d="M0 0L7 4.500V8.500L0 13M30 0L23 4.500V8.500L30 13M7 6.500H23" fill="none" stroke="var(--paper-line)"/>`,
};
Object.assign(SMALL, {
  hardware_robotics: `<rect x="1" y="1" width="30" height="13" ${v("bag-dark")}/><rect width="30" height="13" ${v("bag")}/><rect width="3" height="13" ${v("bag-seal")}/><rect x="6" width="1.500" height="13" ${v("bag-line")}/><rect x="9" width="1.500" height="13" ${v("bag-line")}/>`,
  aerospace_vehicle: `<rect x="1" y="2" width="30" height="13" ${v("pine-side")}/><rect width="30" height="13" ${v("pine")}/><path d="M0 4.500H30M0 8.700H30" stroke="var(--pine-gap)"/><rect width="5" height="13" ${v("pine-end")}/><rect x="25" width="5" height="13" ${v("pine-end")}/>`,
  materials: [0, 1, 2].map((i) => `<rect x="${[1, 0, 2][i]}" y="${i * 4.6}" width="${[29, 32, 29][i]}" height="4.200" ${v("bar")}/><rect x="${[1, 0, 2][i]}" y="${i * 4.6 + 3}" width="${[29, 32, 29][i]}" height="1.200" ${v("bar-dark")}/>`).join(""),
});
/** What goes inside a 34 by 16 svg. */
export const small = (kind: string): string => SMALL[kind] || SMALL.general;

/** The bin of passed packages, seen from above. Newest lands on top. */
export function heap(list: { id: string; kind: string }[], w: number, h: number, step = 15): string {
  return list.map(({ id, kind }, i) => {
    const x = 4 + seed(id, "x") * Math.max(0, w - 42), row = Math.floor(i / Math.max(1, Math.floor(w / 40)));
    return `<g transform="translate(${x.toFixed(1)} ${(h - 26 - row * step - seed(id, "y") * 6).toFixed(1)}) rotate(${((seed(id, "r") - 0.5) * 70).toFixed(0)} 16 7)">${SMALL[kind] || SMALL.general}</g>`;
  }).join("");
}

/** An application, as a box seen from the side. The box opens as it goes on. */
export function stage(status: string, x = 0, y = 0, w = 16, h = 12) {
  const box = (c: string, l: string) => `<rect x="${x + 0.6}" y="${y + 0.6}" width="${w - 1.2}" height="${h - 1.2}" fill="var(--${c})" stroke="var(--${l})" stroke-width="1.200"/>`;
  const tape = `<rect x="${x + w / 2 - w * 0.09}" y="${y + 1.2}" width="${w * 0.18}" height="${h - 2.4}" ${v("tape")}/>`;
  const flaps = `<path d="M${x + 0.6} ${y + 0.6}l${-w * 0.22} ${-h * 0.32}M${x + w - 0.6} ${y + 0.6}l${w * 0.22} ${-h * 0.32}" stroke="var(--kraft-side)" stroke-width="1.800"/>`;
  const lab = `<rect x="${x + w * 0.42}" y="${y + h * 0.28}" width="${w * 0.42}" height="${h * 0.4}" fill="var(--label)"/>`;
  switch (status) {
    case "Saved": return `<rect x="${x + 0.6}" y="${y + 0.6}" width="${w - 1.2}" height="${h - 1.2}" fill="none" stroke="var(--line)" stroke-width="1.200" stroke-dasharray="2.500 2"/>`;
    case "Waiting response": return box("kraft", "kraft-side") + tape;
    case "Assessment": return box("kraft", "kraft-side") + lab;
    case "Interviewing": return flaps + box("kraft", "kraft-side") + lab;
    case "Offer": return flaps + box("green", "green-dark") + lab;
    default: return `<rect x="${x + 0.3}" y="${y + h - 3}" width="${w - 0.6}" height="3" fill="var(--flat)" stroke="var(--kraft-side)" stroke-width=".6"/>`;
  }
}

/** Gravity rollers seen from the side, one every 16px. */
export function rollers(w: number, y: number): string {
  let s = `<rect y="${y + 3}" width="${w}" height="5" ${v("steel-dark")}/>`;
  for (let x = 8; x < w; x += 16) s += `<circle cx="${x}" cy="${y + 5}" r="5" fill="var(--steel-light)" stroke="var(--steel-dark)" stroke-width="1.400"/>`;
  return s;
}

/** Metal lacing: the staggered hooks that join two lengths of belt. */
export const lacing = (id: string): string =>
  `<svg class="lacing" aria-hidden="true" width="100%" height="9"><defs><pattern id="${id}" width="14" height="9" patternUnits="userSpaceOnUse"><path d="M2 1.500V6M9 3V7.500" stroke="var(--steel)" stroke-width="3" stroke-linecap="round"/></pattern></defs><rect y="4" width="100%" height="1.200" fill="#111"/><rect width="100%" height="9" fill="url(#${id})"/></svg>`;

/** Rubber strips under the chute. */
export const curtain = (id: string): string =>
  `<svg class="curtain" aria-hidden="true" width="100%" height="15"><defs><pattern id="${id}" width="63" height="15" patternUnits="userSpaceOnUse"><path d="M0 0H20V13H0ZM21 0H41V11H21ZM42 0H62V14H42Z" ${v("rubber")}/></pattern></defs><rect width="100%" height="15" fill="url(#${id})"/></svg>`;

/** Where the belt goes round its end roller. */
export const end = (): string =>
  `<svg class="belt-end" aria-hidden="true" width="100%" height="30"><rect width="100%" height="10" ${v("belt-1")}/><rect y="10" width="100%" height="8" ${v("belt-2")}/><rect y="18" width="100%" height="6" ${v("belt-3")}/></svg>`;

/** Loading failed: the belt has come apart at a joint, down to the rollers. */
export const parted = (id: string): string => {
  let rolls = "";
  for (let y = 16; y < 84; y += 17) rolls += `<rect y="${y}" width="100%" height="11" ${v("steel")}/><rect y="${y + 8}" width="100%" height="3" ${v("steel-dark")}/>`;
  return `<svg class="parted" aria-hidden="true" width="100%" height="106"><defs><pattern id="${id}" width="14" height="106" patternUnits="userSpaceOnUse"><path d="M3 2V15M10 91V104" stroke="var(--steel-light)" stroke-width="3" stroke-linecap="round"/></pattern></defs><rect y="8" width="100%" height="90" ${v("belt-3")}/>${rolls}<rect width="100%" height="106" fill="url(#${id})"/></svg>`;
};
