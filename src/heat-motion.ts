import { tailwind, unpackTerrain } from "./terrain.ts";
import { gateQuality, CONTACT, V12, V13, V14, gateSide, difficulty, chasePenalty } from "./run-score.ts";
import { skillStep } from "./skills.ts";
import lines from "./heat-lines.json" with { type: "json" };
// A delayed gate candle can release many ticks in one animation frame.
// Sample steering again after at most 100 ms of physics. Keep the unplayed
// ticks for the next frame so the 20 Hz tape stays contiguous.
export function heatFrameTarget(tick: number, elapsed: number, duration: number) {
  return Math.min(tick + 2, duration * 20, Math.floor(elapsed * 20));
}
export const initialMotion = () => [
  0, 0, 12000, 0, 0, 0, 32000, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];
export const packInput = (turn: number, bits: number) =>
  (Math.round(Math.max(-1, Math.min(1, turn)) * 1000) + 1000) | (bits << 11);
const int = Math.trunc;
export function advance(
  s: number[],
  world: number,
  level: number,
  seed: number,
  input: number,
  revision: 10 | 11 | 12 | 13 | 14 = 13,
  bank = 0,
  side = 0,
) {
  if (s[8]) return;
  const turn = (input & 2047) - 1000,
    bits = input >> 11,
    tick = ++s[7];
  const modern = revision >= 11 && (!!(bits & 16) || !!(s[14] & V12));
  const lift = revision >= 13 ? int(Math.abs(bank) / 2) : tailwind(bank, side);
  const v12 = revision >= 12;
  if (revision >= 14) s[14] |= V14;
  if (revision >= 13 && modern) s[14] |= V13;
  if (v12 && modern) s[14] |= V12;
  const wind = revision >= 13 ? -Math.abs(bank) * 2 : v12 ? (lift ? lift : -Math.abs(bank)) : bank;
  const target = (revision >= 13 ? Math.abs(bank) * 450 : lift * 1400 - (v12 ? Math.abs(bank) : bank) * 350) +
    [20000, 18000, 24000][world] +
    5000 * (bits & 1) -
    10000 * ((bits >> 1) & 1) -
    int((Math.abs(turn) * 17) / 10) -
    (s[10] > tick ? 7000 : 0);
  s[2] = Math.min(
    42000,
    Math.max(4000, s[2] + int(((target - s[2]) * 7) / 100)),
  );
  const wasAir = s[4] > 0;
  const grip = s[4] > 0 ? 31 : s[11] > tick ? 14 : 80;
  s[3] += int(((8 * turn + 160 * wind - s[3]) * grip) / 200);
  s[1] += int(s[3] / 20);
  s[0] += int(s[2] / 20);
  if (modern && (revision >= 14 || tick >= 140) && tick % 100 === 40)
    s[12] = Math.abs(s[1]) < 1100 ? 0 : Math.sign(s[1]);
  if (modern && (revision >= 14 || tick >= 140) && tick % 100 >= 40 && tick % 100 <= 68) {
    const distance = int(((60 - (tick % 100)) * s[2]) / 20);
    const inset = int(
      (460 * Math.max(0, Math.min(9000, 25000 - distance, distance + 10000))) /
        9000,
    );
    const x = s[12]
      ? s[12] * Math.max(1100 + inset, s[1] * s[12])
      : Math.max(-1100 + inset, Math.min(1100 - inset, s[1]));
    if (x !== s[1] && distance >= -10000) {
      if (v12 && tick % 100 <= 60) s[14] |= CONTACT;
      s[1] = x;
      s[3] = 0;
    }
  }
  if (bits & 4 && !s[4]) s[5] = 8800 + lift * 760;
  s[5] -= 1150;
  s[4] = Math.max(0, s[4] + int(s[5] / 20));
  if (!s[4]) s[5] = 0;
  if (Math.abs(s[1]) > 5900) s[8] = 1;
  let near = false;
  const line = lines[world];
  while (s[9] < line.length) {
    const [d, x, r, h, tier, kind] = line[s[9]];
    if (d > s[0]) break;
    s[9]++;
    const gap = Math.abs((seed & 1 ? -x : x) - s[1]) - r;
    if (tier <= level && gap < 0 && s[4] < h) {
      if (kind === 1) s[10] = tick + 30;
      else if (kind === 2) s[11] = tick + 32;
      else if (kind === 3) s[5] += 6000;
      else s[8] = 2;
    } else if (modern && tier <= level && gap < 550) near = true;
  }
  const disaster = 300 + (seed % 500);
  const chase =
    [18000, 15500, 21500][world] +
    chasePenalty[level] +
    (tick >= disaster + 40 && tick < disaster + 200 ? 5700 : 0);
  if (modern && tick === disaster + 40) s[6] = Math.min(s[6], revision >= 13 ? 36000 : 19000);
  s[6] = Math.min(45000, Math.max(0, s[6] + int((s[2] - chase) / 20)));
  if (!s[6]) s[8] = 3;
  s[15] = skillStep(
    s[15],
    tick,
    bits,
    turn,
    s[1],
    s[2],
    wasAir,
    s[4] > 0,
    !!s[8],
    true,
    modern ? seed : undefined,
    near,
    revision >= 13,
  );
  if (!modern && tick >= 100 && tick % 100 === 40)
    s[12] = Math.abs(s[1]) < 1100 ? 0 : Math.sign(s[1]);
  if ((revision >= 14 || tick >= 100) && tick % 100 === 60 && !s[8]) {
    s[13]++;
    if (s[12]) {
      if (modern && v12) {
        const q = gateQuality(s[1], s[2], !!(s[14] & CONTACT), world);
        s[14] += (q.points << 4) + (Number(q.scraped) << 13);
      }
      s[14]++;
    }
    s[14] &= ~CONTACT;
  }
}

export function replayHeat(r: any, p: any, h: any) {
  const { grades, flip } = unpackTerrain(r.pad)
  const v14 = !!(r.motion[14] & V14)
  let side = p.previous ?? 0
  const sides: number[] = []
  const v13 = !!(r.motion[14] & V13)
  const seed = v13 ? rideSeed(h.seed, r.owner) : h.seed
  const level = v13 ? difficulty(p.leverage) : p.leverage >= 20 ? 3 : p.leverage >= 10 ? 2 : 1
  const pose = initialMotion(), gates: number[] = []
  pose[14] = r.motion[14] & (V12 | V13 | V14)
  for (const word of r.tape.slice(0, r.motion[7])) {
    const before = pose[13]
    advance(pose,h.world,level,seed,word,v14 ? 14 : v13 ? 13 : r.motion[14] & V12 ? 12 : 11,grades[before-1] ?? 0, flip && pose[7] < flip ? 3-p.side : p.side)
    if (pose[13] !== before) {
      gates.push(pose[12])
      if (v14) {
        side = gateSide(side,pose[12])
        sides.push(side)
      }
    }
  }
  return {pose, gates, sides, side: v14 ? side : p.side, grades: grades.slice(0,pose[13])}
}

// The VRF draw is unavailable until the grid locks. Mix the owner into
// cue timing while keeping the same mirrored obstacle layout for all seats.
export function rideSeed(draw: number, owner: ArrayLike<number>) {
  let n = draw
  for (const byte of Array.from(owner)) n = Math.imul(n ^ byte, 16777619)
  return ((n & ~1) | (draw & 1)) >>> 0
}
