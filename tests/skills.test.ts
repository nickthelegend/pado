import test from "node:test";
import assert from "node:assert/strict";
import { advance, initialMotion, packInput } from "../src/heat-motion.ts";
import {
  SKILLS,
  TRICK,
  skillStep,
  skillPoints,
  skillFlow,
  ridingPoints,
} from "../src/skills.ts";
import { Session } from "../src/replay.ts";
import { featured } from "../server/drop.ts";
import { verify } from "../server/verify.ts";

test("an ollie pays once and a timed, released trick adds ride points and Flow", () => {
  const ride = (jump: number, trick: number, hold = false) => {
    const s = initialMotion();
    for (let t = 1; t <= 106; t++)
      advance(
        s,
        0,
        1,
        232,
        packInput(
          0,
          SKILLS |
            (t === jump ? 4 : 0) |
            (t === trick || (hold && t > trick) ? TRICK : 0),
        ),
      );
    return s;
  };
  const clean = ride(82, 86),
    held = ride(82, 86, true),
    late = ride(82, 94);
  assert.equal(skillPoints(ride(71, 76)[15]), 0);
  assert.equal(skillPoints(held[15]), 5);
  assert.equal(skillPoints(late[15]), 9);
  assert.equal(skillPoints(clean[15]), 20);
  assert.equal(skillFlow(clean[15]), 1.2);
  assert(ridingPoints(clean) > ridingPoints(late));
  assert.deepEqual(clean.slice(0, 15), held.slice(0, 15));
});
test("classic verifier reconstructs v10b rewards and rejects a mid-run protocol switch", () => {
  const track = featured(20806, true, 0);
  const play = (trick: boolean) => {
    const s = new Session(track, "Avalanche");
    for (let i = 1; i <= 140; i++)
      s.step(
        0,
        SKILLS | (i === 82 ? 4 : 0) | (i === 86 && trick ? TRICK : 0),
        null,
      );
    const upload = {
      mode: s.run.course.mode,
      track: track.id,
      frames: s.frames,
      result: s.result(),
      name: "QA",
    };
    verify(track, upload);
    return upload;
  };
  const a = play(true),
    b = play(false);
  assert(a.result.score > b.result.score);
  assert.equal(a.result.balance, b.result.balance);
  assert.deepEqual(a.result.trades, b.result.trades);
  a.frames[3][1] = 0;
  assert.throws(() => verify(track, a), /Invalid input/);
});

test("alternating carve, tuck speed and release thresholds are exact, with a hard ride cap", () => {
  const step = (
    tick: number,
    x: number,
    lean: number,
    speed: number,
    bits = 0,
  ) =>
    skillPoints(
      skillStep(0, tick, SKILLS | bits, lean, x, speed, false, false, false),
    );
  assert.equal(step(35, 1500, 200, 17000), 8);
  assert.equal(step(35, 1499, 200, 17000), 0);
  assert.equal(step(135, -4200, -200, 17000), 8);
  assert.equal(step(135, 3000, 500, 17000), 0);
  assert.equal(step(62, 0, 0, 20500, 1), 3);
  assert.equal(step(62, 0, 0, 20499, 1), 0);
  assert.equal(step(62, 0, 0, 20500, 3), 0);
  const state = initialMotion();
  state[7] = 1300;
  state[14] = 12;
  state[15] = 600;
  assert.equal(ridingPoints(state), 700);
  assert.equal(ridingPoints(state,3), 350);
  assert.equal(ridingPoints(state,2), 700);
  state[15] = 100;
  assert.equal(ridingPoints(state), 600);
});

test("a trick changes only the riding component of an open position", () => {
  const play = (style: boolean) => {
    const track = featured(20806, true, 0);
    const session = new Session(track, "Avalanche");
    const r = session.run;
    for (let i = 1; i <= 600; i++) {
      const aim = i < 117 ? 3.55 : 0;
      const turn = Math.round(
        Math.min(1, Math.max(-1, aim - r.x - r.vx * 0.15)) * 1000,
      );
      session.step(
        turn,
        SKILLS |
          (i % 100 === 82 ? 4 : 0) |
          (style && i % 100 === 86 ? TRICK : 0),
        null,
      );
    }
    return session.result();
  };
  const a = play(true),
    b = play(false);
  assert(a.trades.length > 0);
  assert.deepEqual(
    a.trades.map((t) => [t.marketPoints, t.flow, t.net]),
    b.trades.map((t) => [t.marketPoints, t.flow, t.net]),
  );
  assert.equal(a.balance, b.balance);
  assert(a.score > b.score);
});

import { rhythm, RHYTHM, skillChain, styling } from "../src/skills.ts";

test("seeded bars change the lip, style timing and carve direction and replay exactly", () => {
  const bars = Array.from({ length: 13 }, (_, i) =>
    rhythm(0xfedcba98, 100 * i),
  );
  for (const k of ["carve", "lip", "style", "side", "tuck"] as const)
    assert(new Set(bars.map((b) => b[k])).size > 1);
  for (const [i, cue] of bars.entries()) {
    const sample = (t: number, state = 0, bits = 4, wasAir = false) =>
      skillStep(
        state,
        i * 100 + t,
        SKILLS | bits,
        0,
        0,
        22000,
        wasAir,
        true,
        false,
        true,
        0xfedcba98,
      );
    assert.equal(skillPoints(sample(cue.lip - 1)), 0);
    assert.equal(skillPoints(sample(cue.lip)), 5);
    assert.equal(skillPoints(sample(cue.end)), 5);
    assert.equal(skillPoints(sample(cue.end + 1)), 0);
    for (const age of [cue.style - 1, cue.style, cue.style + 6, cue.style + 7])
      assert.equal(
        styling(sample(cue.lip + age - 1, (age - 1) << 13, TRICK, true)),
        age >= cue.style && age <= cue.style + 6,
      );
  }
});
test("a near miss links into Flow, missing the next lip or crashing drops the combo", () => {
  const seed = 987,
    cue = rhythm(seed, 1);
  const near = skillStep(
    0,
    12,
    SKILLS,
    0,
    0,
    22000,
    false,
    false,
    false,
    true,
    seed,
    true,
  );
  assert.equal(skillPoints(near), 6);
  const combo = skillStep(
    near,
    cue.carve,
    SKILLS,
    cue.side * 300,
    cue.side * 1800,
    23000,
    false,
    false,
    false,
    true,
    seed,
  );
  assert.equal(skillChain(combo), 2);
  for (const crash of [true, false]) {
    const end = skillStep(
      combo,
      crash ? 43 : cue.end + 1,
      SKILLS,
      0,
      0,
      22000,
      false,
      false,
      crash,
      true,
      seed,
    );
    assert.equal(skillChain(end), 0);
    assert.equal(skillPoints(end), skillPoints(combo));
  }
});
test("classic seeded skills verify and cannot switch to fixed rhythm mid-tape", () => {
  const track = featured(20806, true, 0),
    session = new Session(track, "Avalanche");
  for (let t = 1; t < 240; t++) {
    const cue = rhythm(track.seed, t);
    session.step(0, SKILLS | RHYTHM | (t % 100 === cue.lip ? 4 : 0), null);
  }
  const upload = {
    mode: session.run.course.mode,
    track: track.id,
    frames: session.frames,
    result: session.result(),
    name: "QA",
  };
  verify(track, upload);
  session.frames[100][1] ^= RHYTHM;
  assert.throws(() => verify(track, upload), /Invalid input/);
});
