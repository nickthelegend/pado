import { ridePoints as archived } from "./v11-score.ts";
import { ridePoints, V12, V13, qualityPoints } from "./run-score.ts";
// The previously spare last motion word stores the entire ride combo. Old
// 3-bit tapes leave it zero. Market scoring never reads this multiplier.
export const SKILLS = 16,
  TRICK = 8,
  RHYTHM = 32; // classic tape version, never packed into a u16 Heat word
export const tricks = ["Shifty", "Tabletop", "Whip"] as const;
export const skillPoints = (s: number) => s & 1023;
export const skillChain = (s: number) => (s >>> 10) & 7;
export const skillFlow = (s: number) => 1 + skillChain(s) / 10;
export const airtime = (s: number) => (s >>> 13) & 31;
export const styling = (s: number) => !!(s & (1 << 18));
export const carveSide = (tick: number) =>
  Math.floor(tick / 100) % 2 ? -1 : 1;
export const lipIn = (tick: number) => (188 - (tick % 100)) % 100;
// Each five-second bar has its own cues. Keep takeoff and release within
// the bar, so a new tempo never moves the target underneath a jumping rider.
export function rhythm(seed: number | undefined, tick: number, jitter = false) {
  if (seed === undefined)
    return {
      carve: 35,
      side: carveSide(tick),
      tuck: 62,
      lip: 78,
      end: 88,
      style: 3,
    };
  const bar = Math.floor(tick / 100);
  let n = (seed ^ Math.imul(bar + 1, 0x9e3779b9)) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d) >>> 0;
  n = (n ^ (n >>> 15)) >>> 0;
  const lip = bar ? 66 + ((n >>> 12) % 17) : 76 + ((n >>> 12) % 5);
  return {
    carve: jitter ? 21 + (n % 27) : 24 + (n % 16),
    side: n & 128 ? -1 : 1,
    tuck: 46 + ((n >>> 8) % 14),
    lip,
    end: lip + 7 + ((n >>> 21) % 4),
    style: 3 + ((n >>> 24) % 3),
  };
}
export function skillStep(
  state: number,
  tick: number,
  bits: number,
  turn: number,
  x: number,
  speed: number,
  wasAir: boolean,
  airborne: boolean,
  failed: boolean,
  clean = true,
  seed?: number,
  near = false,
  jitter = false,
) {
  if (!(bits & SKILLS)) return state;
  let points = skillPoints(state),
    chain = skillChain(state),
    air = airtime(state),
    styled = styling(state);
  const phase = tick % 100,
    cue = rhythm(seed, tick, jitter),
    side = cue.side;
  let reward = 0;
  if (failed) return points | (1 << 24);
  if (
    !wasAir &&
    airborne &&
    bits & 4 &&
    phase >= cue.lip &&
    phase <= cue.end &&
    !(state & (1 << 19))
  ) {
    air = 1;
    reward = 5;
  } else if (air && airborne) {
    air = Math.min(31, air + 1);
    if (
      air >= cue.style &&
      air <= cue.style + 6 &&
      bits & TRICK &&
      !(state & (1 << 20))
    )
      styled = true;
  } else if (air) {
    if (
      clean &&
      air >= 9 &&
      air <= 23 &&
      Math.abs(turn) <= 350 &&
      !(bits & TRICK)
    )
      reward = styled ? 14 : 4;
    else chain = 0;
    styled = false;
    air = 0;
  } else if (
    phase === cue.carve &&
    side * x >= 1500 &&
    side * x <= 4200 &&
    side * turn >= 200 &&
    !airborne
  )
    reward = 8;
  else if (
    phase === cue.tuck &&
    (bits & 3) === 1 &&
    !airborne &&
    speed >= 20500
  )
    reward = 3;
  // A skipped takeoff ends the chain. A close pass is awarded once at
  // the obstacle plane, even when the same sample also earns a skill.
  if (seed !== undefined && phase === cue.end + 1 && !air && !reward) chain = 0;
  if (near) reward += 6;
  if (reward) {
    points = Math.min(600, points + Math.trunc((reward * (10 + chain)) / 10));
    chain = Math.min(5, chain + 1);
  }
  return (
    points |
    (chain << 10) |
    (air << 13) |
    (Number(styled) << 18) |
    ((bits & 12) << 17) |
    (1 << 24) |
    (Number(near) << 25) |
    (Number(seed !== undefined) << 26)
  );
}
export function ridingPoints(s: number[], status = 1) {
  const points = s[14] & V12
    ? ridePoints(s[7], qualityPoints(s[14]), skillPoints(s[15]))
    : archived(s[7], s[14], skillPoints(s[15]));
  if (s[14] & V13 && status >= 2 && status <= 4) return Math.floor(points / 2);
  return status === 4 ? 0 : status === 3 ? Math.floor(points / 2) : points;
}
