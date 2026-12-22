// Live Heat decision state. All positions are millimetres, speeds mm/s.
// The renderer interpolates this 20 Hz state. No client coordinates enter the program.
use crate::lines::LINES;
pub type Motion = [i32; 16];
pub const INITIAL: Motion = [0, 0, 12000, 0, 0, 0, 32000, 0, 0, 0, 0, 0, 0, 0, 0, 0];
// Each confirmed five-second bar gets three bits of signed grade. Ride.pad
// reserves bit zero for the permission flag, then twelve grades and the
// optional flip tick. The side stays private until the position returns.
pub fn terrain(open: u64, close: u64, side: u8) -> u8 {
    if open == 0 || open == close {
        return 0;
    }
    let magnitude = (1 + open.abs_diff(close) as u128 * 20_000 / open as u128).min(3) as u8;
    let up = close > open;
    (if up { magnitude } else { 8 - magnitude })
        | if side == if up { 1 } else { 2 } { 8 } else { 0 }
}
pub fn unpack(path: &[u8; 6]) -> u64 {
    let mut bytes = [0; 8];
    bytes[..6].copy_from_slice(path);
    u64::from_le_bytes(bytes)
}
pub fn section(path: &[u8; 6], gates: i32, side: u8) -> u8 {
    if !(1..=12).contains(&gates) {
        return 0;
    }
    let i = (gates - 1) as usize;
    let code = ((unpack(path) >> (1 + 3 * i)) & 7) as u8;
    code | if (side == 1 && grade(code) > 0) || (side == 2 && grade(code) < 0) {
        8
    } else {
        0
    }
}
fn grade(code: u8) -> i32 {
    ((code as i32 + 4) & 7) - 4
}
// Keep the raw five-second absolute return separate from visual grades.
pub fn move_ppm(open: u64, close: u64) -> u32 {
    ((open.abs_diff(close) as u128 * 1_000_000 / open.max(1) as u128).min(u32::MAX as u128)) as u32
}
pub fn sigma(sum_ppm: u32, gates: i32) -> u64 {
    (sum_ppm as u64 * 3464 / (1000 * gates.max(1) as u64)).max(150)
}
// Additional pressure comes from the chase, even on hazard-free lines.
pub fn ride_seed(draw: u32, owner: &[u8; 32]) -> u32 {
    let n = owner
        .iter()
        .fold(draw, |n, byte| (n ^ *byte as u32).wrapping_mul(16777619));
    (n & !1) | (draw & 1)
}
pub fn difficulty(leverage: u8) -> i32 {
    match leverage {
        50 => 7,
        40..=49 => 6,
        30..=39 => 5,
        25..=29 => 4,
        20..=24 => 3,
        10..=19 => 2,
        _ => 1,
    }
}
pub fn read_cap(leverage: u8) -> u16 {
    let l = leverage.clamp(1, 50) as u16;
    match l {
        1..=9 => 130 + 2 * (l - 1),
        10..=19 => 226 + l - 10,
        _ => 270 + l - 20,
    }
}
pub fn run_score(
    ride: i32,
    status: u8,
    entry: u64,
    exit: u64,
    side: u8,
    sigma_ppm: u64,
    held: i32,
    leverage: u8,
    net: i64,
) -> i32 {
    let ride = ride.clamp(0, 700);
    if (2..=4).contains(&status) {
        return ride / 2;
    }
    if status != 1 || net <= 0 || exit == 0 || entry == 0 || side == 0 {
        return ride;
    }
    let gain = if side == 1 {
        exit.saturating_sub(entry)
    } else {
        entry.saturating_sub(exit)
    };
    let scale = 3 * entry as u128 * sigma_ppm.max(150) as u128;
    let read = (gain as u128 * 2_000_000).min(scale)
        * read_cap(leverage) as u128
        * held.clamp(0, 1200) as u128
        / (1200 * scale);
    ride + read as i32
}
#[allow(dead_code)]
pub fn step(s: &mut Motion, world: usize, level: i32, seed: u32, input: u16) {
    descend(s, world, level, seed, input, 0)
}
pub fn descend(s: &mut Motion, world: usize, level: i32, seed: u32, input: u16, code: u8) {
    if s[8] != 0 {
        return;
    }
    let turn = (input & 2047) as i32 - 1000;
    let bits = input >> 11;
    let modern = bits & 16 != 0 || s[14] & V12 != 0;
    let tuck = (bits & 1) as i32;
    let brake = ((bits >> 1) & 1) as i32;
    let tick = s[7] + 1;
    s[7] = tick;
    let bank = grade(code);
    let lift = bank.abs() / 2;
    let wind = -bank.abs() * 2;
    if modern {
        s[14] |= V12 | V13;
    }
    let target = bank.abs() * 450 + [20000, 18000, 24000][world] + 5000 * tuck
        - 10000 * brake
        - turn.abs() * 17 / 10
        - if s[10] > tick { 7000 } else { 0 };
    s[2] = (s[2] + (target - s[2]) * 7 / 100).clamp(4000, 42000);
    let was_air = s[4] > 0;
    let grip = if s[4] > 0 {
        31
    } else if s[11] > tick {
        14
    } else {
        80
    };
    s[3] += (8 * turn + 160 * wind - s[3]) * grip / 200;
    s[1] += s[3] / 20;
    s[0] += s[2] / 20;
    if modern && (s[14] & V14 != 0 || tick >= 140) && tick % 100 == 40 {
        s[12] = lane(s[1]);
    }
    if modern && (s[14] & V14 != 0 || tick >= 140) && (40..=68).contains(&(tick % 100)) {
        let distance = (60 - tick % 100) * s[2] / 20;
        let x = constrain(s[1], s[12], distance);
        if x != s[1] {
            if tick % 100 <= 60 {
                s[14] |= CONTACT;
            }
            s[1] = x;
            s[3] = 0;
        }
    }
    if bits & 4 != 0 && s[4] == 0 {
        s[5] = 8800 + lift * 760
    }
    s[5] -= 1150;
    s[4] = (s[4] + s[5] / 20).max(0);
    if s[4] == 0 {
        s[5] = 0
    }
    if s[1].abs() > 5900 {
        s[8] = 1
    }
    let mut near = false;
    let line = LINES[world];
    while (s[9] as usize) < line.len() {
        let [d, x, r, h, tier, kind] = line[s[9] as usize];
        if d > s[0] {
            break;
        }
        s[9] += 1;
        let x = if seed & 1 == 0 { x } else { -x };
        let gap = (x - s[1]).abs() - r;
        if tier <= level && gap < 0 && s[4] < h {
            match kind {
                1 => s[10] = tick + 30,
                2 => s[11] = tick + 32,
                3 => s[5] += 6000,
                _ => s[8] = 2,
            }
        } else if modern && tier <= level && gap < 550 {
            near = true;
        }
    }
    let disaster = 300 + (seed % 500) as i32;
    let chase = [18000, 15500, 21500][world]
        + [0, 0, 850, 1450, 1580, 1710, 1840, 1970][level as usize]
        + if (disaster + 40..disaster + 200).contains(&tick) {
            5700
        } else {
            0
        };
    if modern && tick == disaster + 40 {
        s[6] = s[6].min(36000);
    }
    s[6] = chase_gap(s[6], s[2], chase, false);
    if s[6] == 0 {
        s[8] = 3
    }
    s[15] = skill_step(s, bits, turn, was_air, seed, near, true);
    // Candles close every 100 frames. Lock the lane at the splitter, 1s before the arch.
    if !modern && tick >= 100 && tick % 100 == 40 {
        s[12] = if s[1].abs() < 1100 { 0 } else { s[1].signum() }
    }
    if (s[14] & V14 != 0 || tick >= 100) && tick % 100 == 60 && s[8] == 0 {
        s[13] += 1;
        if s[12] != 0 {
            if modern {
                let (quality, scraped) = gate_quality(s[1], s[2], s[14] & CONTACT != 0, world);
                s[14] += (quality << 4) + ((scraped as i32) << 13);
            }
            s[14] += 1
        }
        s[14] &= !CONTACT;
    }
}

pub fn lane(x: i32) -> i32 {
    if x.abs() < 1100 {
        0
    } else {
        x.signum()
    }
}

// Same divider and two-second disaster impact as classic, in millimetres.
pub fn constrain(x: i32, lane: i32, distance: i32) -> i32 {
    if distance < -10000 {
        return x;
    }
    let inset = 460 * (25000 - distance).min(distance + 10000).clamp(0, 9000) / 9000;
    if lane == 0 {
        x.clamp(-1100 + inset, 1100 - inset)
    } else {
        lane * (1100 + inset).max(x * lane)
    }
}

pub fn chase_gap(gap: i32, speed: i32, chase: i32, impact: bool) -> i32 {
    let gap = if impact { gap.min(19000) } else { gap };
    (gap + (speed - chase) / 20).clamp(0, 45000)
}

fn rhythm(seed: u32, tick: i32, jitter: bool) -> [i32; 6] {
    let bar = tick as u32 / 100;
    let n = seed ^ (bar + 1).wrapping_mul(0x9e3779b9);
    let n = (n ^ (n >> 16)).wrapping_mul(0x7feb352d);
    let n = n ^ (n >> 15);
    let lip = if bar == 0 {
        76 + (n >> 12) % 5
    } else {
        66 + (n >> 12) % 17
    } as i32;
    [
        if jitter {
            21 + (n % 27) as i32
        } else {
            24 + (n % 16) as i32
        },
        if n & 128 != 0 { -1 } else { 1 },
        46 + ((n >> 8) % 14) as i32,
        lip,
        lip + 7 + ((n >> 21) % 4) as i32,
        3 + ((n >> 24) % 3) as i32,
    ]
}

// Mirrors src/skills.ts. State is entirely reconstructed from the tape.
// Bits 0–9 points, 10–12 chain, 13–17 airtime, 18 trick, 19–20 button
// latches, 24 skill rules. No client-supplied awards or market modifiers.
pub fn skill_step(
    s: &Motion,
    bits: u16,
    turn: i32,
    was_air: bool,
    seed: u32,
    near: bool,
    clean: bool,
) -> i32 {
    let old = s[15];
    if bits & 16 == 0 {
        return old;
    }
    let tick = s[7];
    let phase = tick % 100;
    let [carve, side, tuck, lip, end, style] = rhythm(seed, tick, s[14] & V13 != 0);
    let airborne = s[4] > 0;
    let mut points = old & 1023;
    let mut chain = (old >> 10) & 7;
    let mut air = (old >> 13) & 31;
    let mut styled = old & (1 << 18) != 0;
    let mut reward = 0;
    if s[8] != 0 {
        return points | (1 << 24);
    }
    if !was_air && airborne && bits & 4 != 0 && (lip..=end).contains(&phase) && old & (1 << 19) == 0
    {
        air = 1;
        reward = 5;
    } else if air > 0 && airborne {
        air = (air + 1).min(31);
        if (style..=style + 6).contains(&air) && bits & 8 != 0 && old & (1 << 20) == 0 {
            styled = true;
        }
    } else if air > 0 {
        if clean && (9..=23).contains(&air) && turn.abs() <= 350 && bits & 8 == 0 {
            reward = if styled { 14 } else { 4 };
        } else {
            chain = 0;
        }
        styled = false;
        air = 0;
    } else if phase == carve
        && (1500..=4200).contains(&(side * s[1]))
        && side * turn >= 200
        && !airborne
    {
        reward = 8;
    } else if phase == tuck && bits & 3 == 1 && !airborne && s[2] >= 20500 {
        reward = 3;
    }
    if phase == end + 1 && air == 0 && reward == 0 {
        chain = 0;
    }
    if near {
        reward += 6;
    }
    if reward > 0 {
        points = (points + reward * (10 + chain) / 10).min(600);
        chain = (chain + 1).min(5);
    }
    points
        | (chain << 10)
        | (air << 13)
        | ((styled as i32) << 18)
        | (((bits & 12) as i32) << 17)
        | (1 << 24)
        | ((near as i32) << 25)
        | (1 << 26)
}

// Word 14: passes (4), gate quality (9), scrapes (4), current
// divider contact (1), v12 marker (1). A skipped lane earns nothing.
const CONTACT: i32 = 1 << 17;
pub const V14: i32 = 1 << 20;
// Negative x is the red gate. The unpainted centre preserves the position.
pub fn gate_side(current: u8, lane: i32) -> u8 {
    match lane {
        -1 => 2,
        1 => 1,
        _ => current,
    }
}
pub const V13: i32 = 1 << 19;
pub const V12: i32 = 1 << 18;
fn gate_quality(x: i32, speed: i32, contact: bool, world: usize) -> (i32, bool) {
    let error = (x.abs() - 3550).abs();
    let scraped = contact || error > 1850;
    let line = (10 - error / 185).max(0);
    let pace = ((speed - [16000, 14000, 20000][world]) / 2000).clamp(0, 4);
    (
        if scraped {
            (line + pace) / 2
        } else {
            line + pace + 3
        },
        scraped,
    )
}
pub fn ride_points(s: &Motion) -> i32 {
    let raw = (s[15] & 1023).min(570);
    let skill = raw - raw * raw * 144 / (570 * 570);
    let quality = ((s[14] >> 4) & 511).min(204);
    ((s[7] * 70 / 1200).min(70) + quality + skill).max(i32::from(s[7] > 0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoring_and_direction() {
        for ride in [1, 401, 700, 999] {
            let score =
                |status, exit, held| run_score(ride, status, 1_000_000, exit, 1, 200, held, 50, 1);
            assert_eq!(score(1, 999_000, 1200), ride.min(700));
            assert_eq!(score(1, 1_000_100, 600), ride.min(700) + 50);
            assert_eq!(score(1, 1_001_000, 1200), ride.min(700) + 300);
            assert_eq!(score(3, 1_001_000, 1200), ride.min(700) / 2);
            for status in [2, 4] {
                assert_eq!(score(status, 999_000, 1200), ride.min(700) / 2);
            }
        }
        assert_eq!(
            run_score(700, 1, 1_000_000, 999_000, 2, 200, 1200, 50, 1),
            1000
        );
        assert_eq!(terrain(100, 101, 1), 11);
        assert_eq!(terrain(101, 100, 2), 13);
        assert_eq!(sigma(200, 2), 346);
    }
    #[test]
    fn fees_raw_volatility_and_mirror_symmetry() {
        for net in [-1, 0, 1] {
            assert_eq!(
                run_score(400, 1, 1000000, 1003000, 1, 2000, 1200, 1, net),
                if net > 0 { 530 } else { 400 }
            );
        }
        assert_eq!(sigma(move_ppm(1000000, 999000), 1), 3464);
        for world in 0..3 {
            for side in [1, 2] {
                let (mut a, mut b) = (INITIAL, INITIAL);
                for tick in 1..=80 {
                    let input = 1000 | ((17 + 4 * u16::from(tick == 30)) << 11);
                    descend(
                        &mut a,
                        world,
                        2,
                        123,
                        input,
                        terrain(1000000, 1000100, side),
                    );
                    descend(
                        &mut b,
                        world,
                        2,
                        123,
                        input,
                        terrain(1000000, 999900, 3 - side),
                    );
                    assert_eq!(a, b);
                }
            }
        }
        assert_eq!(gate_quality(3550, 24000, false, 0), (17, false));
        assert_eq!(gate_quality(-3550, 24000, true, 0), (7, true));
        let mut s = INITIAL;
        s[7] = 1300;
        assert_eq!(ride_points(&s), 70);
        s[14] = 204 << 4;
        s[15] = 570;
        assert_eq!(ride_points(&s), 700);
    }
    #[test]
    fn divider_and_disaster_boundaries() {
        assert_eq!([-1100, -1099, 0, 1099, 1100].map(lane), [-1, 0, 0, 0, 1]);
        assert_eq!(constrain(-3100, 1, 10000), 1560);
        assert_eq!(constrain(2400, 0, 10000), 640);
        assert_eq!(constrain(-3200, 1, -10001), -3200);
        assert_eq!(chase_gap(45000, 20000, 23700, true), 18815);
        assert_eq!(chase_gap(184, 20000, 23700, true), 0);
        assert_eq!(chase_gap(186, 20000, 23700, true), 1);
    }
    #[test]
    fn seeded_disaster_hits_and_terminates_rides_in_all_worlds() {
        for world in 0..3 {
            let mut s = INITIAL;
            s[7] = 339;
            s[6] = 1;
            step(&mut s, world, 1, 0, 1000 | (16 << 11));
            assert_eq!(s[8], 3);
            let terminal = s;
            step(&mut s, world, 1, 0, 1000 | (16 << 11));
            assert_eq!(s, terminal);
        }
    }
}
