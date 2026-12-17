#!/usr/bin/env node
// Draws the last 12 months of GitHub contributions as an animated 3D skyline (SVG).
// No dependencies. Text is drawn from glyphs.json, so it renders the same everywhere.
//
//   GITHUB_TOKEN=... node skyline.mjs --user <login> --out dist/skyline.svg
//   node skyline.mjs --data calendar.json --out skyline.svg     (offline, for previews)

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = {};
process.argv.slice(2).forEach((v, i, a) => { if (v.startsWith("--")) args[v.slice(2)] = a[i + 1]; });
const here = dirname(fileURLToPath(import.meta.url));
const atlas = JSON.parse(readFileSync(join(here, "glyphs.json"), "utf8"));

async function fetchCalendar() {
  if (args.data) return JSON.parse(readFileSync(args.data, "utf8"));
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  if (!args.user) throw new Error("--user is required");
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{
    totalContributions weeks{contributionDays{date contributionCount contributionLevel weekday}}}}}}`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "profile-skyline" },
    body: JSON.stringify({ query, variables: { login: args.user } }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json;
}

// ---------- palette (matches the rest of the profile)
const PANEL = "#0f141c", BORDER = "#1f2733", TEXT = "#e6edf3", SOFT = "#7d8794", DIM = "#5b6573";
const AMBER = "#ffb547", TEAL = "#5eead4";
const TOP = ["#1a2330", "#1f5c55", "#2f9486", "#5eead4", "#ffb547"]; // by GitHub contribution level 0-4
const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

const shade = (hex, f) => "#" + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * f)
  .toString(16).padStart(2, "0")).join("");
const fmt = n => n.toLocaleString("en-US");
const plural = (n, w) => `${fmt(n)} ${w}${n === 1 ? "" : "s"}`;
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- text as glyph outlines
const glyphDefs = new Map();
function glyph(font, ch) {
  const f = atlas[font];
  return f.glyphs[ch] ?? f.glyphs["?"];
}
function textWidth(s, font, size) {
  let w = 0;
  for (const ch of s) w += glyph(font, ch)[0];
  return (w * size) / atlas[font].upm;
}
function text(x, y, s, font, size, fill, anchor = "start", extra = "") {
  const sc = size / atlas[font].upm;
  const w = textWidth(s, font, size);
  const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  let cx = 0, uses = "";
  for (const ch of s) {
    const g = glyph(font, ch);
    if (ch.trim()) {
      const key = font + ch;
      if (!glyphDefs.has(key)) glyphDefs.set(key, { id: `${font}g${glyphDefs.size}`, d: g[1] });
      uses += `<use href="#${glyphDefs.get(key).id}" x="${Math.round(cx)}"/>`;
    }
    cx += g[0];
  }
  return `<g transform="translate(${x0.toFixed(1)} ${y.toFixed(1)}) scale(${sc.toFixed(5)} ${(-sc).toFixed(5)})" fill="${fill}"${extra}>${uses}</g>`;
}

// ---------- data
const cal = (await fetchCalendar()).data.user.contributionsCollection.contributionCalendar;
const cells = cal.weeks.flatMap((wk, w) => wk.contributionDays.map(d => ({
  w, d: d.weekday, date: d.date, count: d.contributionCount, level: LEVEL[d.contributionLevel] ?? 0,
})));
const total = cal.totalContributions ?? cells.reduce((s, c) => s + c.count, 0);
const max = Math.max(0, ...cells.map(c => c.count));
const busiest = max > 0 ? cells.find(c => c.count === max) : null;
const byDay = Array(7).fill(0);
cells.forEach(c => { byDay[c.d] += c.count; });
const topDay = byDay.indexOf(Math.max(...byDay));
const today = cells[cells.length - 1];
const dateLabel = iso => { const [, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}`; };

// ---------- geometry: weeks run right and down, weekdays run left and down
const W = 1000, H = 480;
const U1 = [12.2, 4.0], U2 = [-8.4, 6.0], O = [118, 178], GAP = 0.13, HMAX = 84;
const P = (w, d) => [O[0] + w * U1[0] + d * U2[0], O[1] + w * U1[1] + d * U2[1]];
const pts = (arr, dy = 0) => arr.map(([x, y]) => `${x.toFixed(1)},${(y - dy).toFixed(1)}`).join(" ");
const heightOf = c => (c.count > 0 ? 7 + (HMAX - 7) * Math.sqrt(c.count / max) : 0);

const order = [...cells].sort((a, b) => (a.w + a.d) - (b.w + b.d) || a.w - b.w);
let city = "";
for (const c of order) {
  const { w, d } = c;
  const p0 = P(w + GAP, d + GAP), p1 = P(w + 1 - GAP, d + GAP), p2 = P(w + 1 - GAP, d + 1 - GAP), p3 = P(w + GAP, d + 1 - GAP);
  const h = heightOf(c);
  const top = TOP[c.level];
  let shape = "";
  if (h > 0) {
    shape += `<polygon points="${pts([p3, p2, [p2[0], p2[1] - h], [p3[0], p3[1] - h]])}" fill="${shade(top, 0.6)}"/>`;
    shape += `<polygon points="${pts([p1, p2, [p2[0], p2[1] - h], [p1[0], p1[1] - h]])}" fill="${shade(top, 0.42)}"/>`;
  }
  shape += `<polygon points="${pts([p0, p1, p2, p3], h)}" fill="${top}"/>`;
  shape += `<polygon class="s" points="${pts([p0, p1, p2, p3], h)}" fill="#ffffff" style="animation-delay:${(2.4 + w * 0.035).toFixed(3)}s"/>`;
  const delay = (0.15 + w * 0.022).toFixed(3);
  city += h > 0
    ? `<g class="r" style="animation-delay:${delay}s"><g class="t" style="animation-delay:${(0.9 + w * 0.018).toFixed(3)}s">${shape}</g></g>`
    : `<g class="r" style="animation-delay:${delay}s">${shape}</g>`;
}

// today marker
let marks = "";
{
  const { w, d } = today;
  const h = heightOf(today);
  const q = [P(w + GAP, d + GAP), P(w + 1 - GAP, d + GAP), P(w + 1 - GAP, d + 1 - GAP), P(w + GAP, d + 1 - GAP)];
  marks += `<polygon class="p" points="${pts(q, h)}" fill="none" stroke="${AMBER}" stroke-width="1.6"/>`;
  const [tx, ty] = P(w + 1, d + 1);
  marks += text(tx + 6, ty + 12, "today", "jb4", 10.5, SOFT);
}
// busiest-day callout
if (busiest) {
  const [bx, by] = P(busiest.w + 0.5, busiest.d + 0.5);
  const topY = by - heightOf(busiest);
  const lx = Math.min(bx, 740);
  marks += `<g class="fi"><path d="M${bx.toFixed(1)} ${(topY - 4).toFixed(1)} V${(topY - 26).toFixed(1)}" stroke="${AMBER}" stroke-opacity=".6" stroke-dasharray="2 3"/>`
    + `${text(lx, topY - 32, `${dateLabel(busiest.date)} · ${plural(busiest.count, "contribution")}`, "jb4", 11, AMBER, "middle")}</g>`;
}

// month labels along the front edge
let months = "", lastX = -99;
cal.weeks.forEach((wk, w) => {
  const first = wk.contributionDays.find(d => Number(d.date.slice(8)) === 1);
  if (!first) return;
  const [x, y] = P(w, 7);
  if (x - lastX < 34) return;
  lastX = x;
  months += text(x + 2, y + 13, MONTHS[Number(first.date.slice(5, 7)) - 1], "jb4", 11, DIM);
});

// header, stats, legend
const hdr = text(36, 52, "contribution skyline", "sg7", 22, TEXT)
  + text(36, 74, "last 12 months · rebuilt daily by GitHub Actions", "jb4", 12, DIM);
const sx = 812;
const stat = (y, label, value, sub, size = 24) =>
  text(sx, y, label, "jb4", 12, DIM) + text(sx, y + size + 8, value, "sg7", size, TEXT) + text(sx, y + size + 28, sub, "jb4", 11, SOFT);
const stats = `<rect x="${sx - 24}" y="44" width="1" height="${H - 88}" fill="${BORDER}"/>`
  + stat(66, "contributions", fmt(total), "in the last 12 months", 40)
  + `<rect x="${sx}" y="164" width="150" height="1" fill="${BORDER}"/>`
  + stat(190, "busiest day", busiest ? dateLabel(busiest.date) : "—", busiest ? plural(busiest.count, "contribution") : "no activity yet")
  + `<rect x="${sx}" y="270" width="150" height="1" fill="${BORDER}"/>`
  + stat(296, "most active on", max > 0 ? DAYS[topDay] : "—", max > 0 ? plural(byDay[topDay], "contribution") : "");
let legend = text(36, H - 28, "less", "jb4", 11, DIM);
TOP.forEach((c, i) => { legend += `<rect x="${72 + i * 16}" y="${H - 38}" width="11" height="11" rx="2" fill="${c}"/>`; });
legend += text(72 + 5 * 16 + 4, H - 28, "more", "jb4", 11, DIM);

const css = `
.r{animation:r .7s cubic-bezier(.2,.7,.2,1) both}
@keyframes r{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.t{transform-box:fill-box;transform-origin:50% 100%;animation:t 1s cubic-bezier(.2,.8,.2,1) both}
@keyframes t{from{transform:scaleY(.08)}to{transform:scaleY(1)}}
.s{opacity:0;animation:s 6s linear infinite}
@keyframes s{0%{opacity:0}3%{opacity:.22}10%{opacity:0}100%{opacity:0}}
.p{animation:p 1.6s ease-in-out infinite}
@keyframes p{50%{stroke-opacity:.25}}
.fi{animation:fi .6s ease-out 2s both}
@keyframes fi{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion: reduce){*{animation:none!important}.s{opacity:0}}`;

const title = `Contribution skyline: ${plural(total, "contribution")} in the last 12 months`;
const desc = busiest
  ? `Busiest day ${dateLabel(busiest.date)} with ${plural(busiest.count, "contribution")}. Most active on ${DAYS[topDay]}.`
  : "No public contributions in the last 12 months.";

const body = [hdr, `<g>${city}</g>`, marks, months, stats, legend].join("");
const defs = [...glyphDefs.values()].map(g => `<path id="${g.id}" d="${g.d}"/>`).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d">`
  + `<title id="t">${esc(title)}</title><desc id="d">${esc(desc)}</desc><style>${css}</style>`
  + `<defs>${defs}<pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="#18202b"/></pattern>`
  + `<radialGradient id="glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(470 300) scale(420 220)">`
  + `<stop offset="0" stop-color="${TEAL}" stop-opacity=".07"/><stop offset="1" stop-color="${TEAL}" stop-opacity="0"/></radialGradient>`
  + `<clipPath id="cf"><rect width="${W}" height="${H}" rx="16"/></clipPath></defs>`
  + `<g clip-path="url(#cf)"><rect width="${W}" height="${H}" fill="${PANEL}"/><rect width="${W}" height="${H}" fill="url(#dots)"/>`
  + `<rect width="${W}" height="${H}" fill="url(#glow)"/></g>`
  + `<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="15.5" fill="none" stroke="${BORDER}"/>`
  + body + `</svg>`;

const out = args.out ?? "skyline.svg";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, svg);
console.log(`wrote ${out} (${(svg.length / 1024).toFixed(1)} KB): ${title}`);
