// Turns spoken English words into arm commands. No browser code here, so Node can test it.
(function (g) {
  'use strict';
  // ---- arm geometry: the same numbers as in logiikka.h ----
  const SHOULDER = 139.5, LEN = 90, Z_MIN = 126, YAW_MAX = 85, A1 = [32, 95], A2 = [-62, 8], DIFF = [25, 106];
  const HOME = { yaw: 0, r: 100, z: 197 }, D = 180 / Math.PI, E = 0.02;
  function allowed(p) {
    if (![p.yaw, p.r, p.z].every(Number.isFinite) || Math.abs(p.yaw) > YAW_MAX + E) return false;
    const dz = p.z - SHOULDER, d = Math.hypot(p.r, dz);
    if (p.r <= 1 || d >= 2 * LEN - 0.5) return false;
    const b = Math.atan2(dz, p.r) * D, h = Math.acos(d / (2 * LEN)) * D, a1 = b + h, a2 = b - h;
    return a1 >= A1[0] - E && a1 <= A1[1] + E && a2 >= A2[0] - E && a2 <= A2[1] + E && a1 - a2 >= DIFF[0] - E && a1 - a2 <= DIFF[1] + E && p.z >= Z_MIN - 0.1;
  }
  // Farthest allowed point on the straight way from a to b. Returns null when there is no room to move.
  function clip(a, b) {
    let last = null;
    for (let i = 1; i <= 100; i++) {
      const p = { yaw: a.yaw + (b.yaw - a.yaw) * i / 100, r: a.r + (b.r - a.r) * i / 100, z: a.z + (b.z - a.z) * i / 100 };
      if (!allowed(p)) break;
      last = p;
    }
    if (!last) return null;
    const p = { yaw: +last.yaw.toFixed(1), r: +last.r.toFixed(1), z: Math.max(Z_MIN, +last.z.toFixed(1)) };
    return allowed(p) && (Math.abs(p.yaw - a.yaw) >= 1 || Math.abs(p.r - a.r) >= 1 || Math.abs(p.z - a.z) >= 1) ? p : null;
  }
  // ---- words ----
  const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const has = (t, re) => re.test(' ' + t + ' ');
  const NOT = /\s(don't|dont|do not|never|not)\s/;
  const STOP = /\s(stop|halt|freeze)\s/;
  const WAKE = /\s(robot|robots|robo)\s/;
  const MOOD = [[0, /\s(wake up|good morning)\s/], [2, /\s(sleep|good night|goodnight)\s/], [1, /\s(good (job|robot|boy|girl|work)|well done|thank you|thanks|i love you|you are (cute|nice|great))\s/]];
  const RULES = [
    ['save', /\s(save|remember)\s/],
    ['pick', /\s(pick( it)? up|pick( it)?|grab( it)?)\s/],
    ['place', /\s(put( it)? down|place( it)?|drop it)\s/],
    ['wave', /\s(wave|say hi|say hello)\s/],
    ['home', /\s(home|rest)\s/],
    ['spot', /\s(spot)\s/],
    ['open', /\s(open|release|let go)\s/],
    ['close', /\s(close|grip|squeeze)\s/],
    ['left', /\s(left)\s/],
    ['right', /\s(right)\s/],
    ['up', /\s(up|higher|raise|lift)\s/],
    ['down', /\s(down|lower)\s/],
    ['forward', /\s(forward|forwards|farther|further)\s/],
    ['back', /\s(back|backward|backwards|closer)\s/],
  ];
  function clean(s) { return String(s).toLowerCase().replace(/’/g, "'").replace(/°/g, ' degrees ').replace(/(\d)[,.](\d)/g, '$1.$2').replace(/[^a-z0-9'. ]+/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim(); }
  function number(t) {
    const m = t.match(/(?:^|\s)(\d+(?:\.\d+)?)(?=\s|$|cm|mm)/); if (m) return +m[1];
    for (const w of t.split(' ')) if (Object.prototype.hasOwnProperty.call(NUM, w)) return NUM[w];
    return null;
  }
  // Returns {cmd, ...} | {cmd:'stop'} | null. needWake: ignore everything except stop unless the wake word was said.
  function parse(text, needWake) {
    const t = clean(text); if (!t) return null;
    if (has(t, STOP)) return { cmd: 'stop' };
    if (needWake && !has(t, WAKE)) return null;
    if (has(t, NOT)) return null;
    const rest = (' ' + t + ' ').replace(new RegExp(WAKE.source, 'g'), ' ').trim();
    const m = MOOD.find(q => has(t, q[1])); if (m) return { cmd: 'mood', n: m[0] };
    const hit = RULES.find(r => has(rest, r[1])); if (!hit) return null;
    const c = { cmd: hit[0] }, n = number(rest);
    if (c.cmd === 'save' || c.cmd === 'spot') { if (![1, 2, 3].includes(n)) return null; c.n = n; return c; }
    if (['left', 'right', 'up', 'down', 'forward', 'back'].includes(c.cmd)) {
      const small = has(rest, /\s(little|bit|slightly)\s/), big = has(rest, /\s(lot|much|far)\s/), turn = c.cmd === 'left' || c.cmd === 'right';
      c.by = turn ? (small ? 10 : big ? 60 : 30) : (small ? 10 : big ? 50 : 25);
      if (n !== null && n > 0) c.by = turn ? n : has(rest, /\s\d*(\.\d+)?\s?(mm|millimeters?|millimetres?)\s/) ? n : n * 10;   // plain numbers are centimetres
    }
    return c;
  }
  // Builds the steps for one command. state = {yaw,r,z,grip}, spots = {1:{yaw,r,z},...}
  function plan(c, s, spots) {
    const move = p => ({ move: p }), grip = v => ({ grip: v }), here = { yaw: s.yaw, r: s.r, z: s.z };
    const go = p => { const q = clip(here, p); return q ? { steps: [move(q)], short: Math.abs(q.yaw - p.yaw) > 1 || Math.abs(q.r - p.r) > 1 || Math.abs(q.z - p.z) > 1 } : { error: 'limit' }; };
    switch (c.cmd) {
      case 'open': return { steps: [grip(100)] };
      case 'close': return { steps: [grip(0)] };
      case 'home': return { steps: [move({ ...HOME })] };
      case 'left': return go({ ...here, yaw: s.yaw + c.by });
      case 'right': return go({ ...here, yaw: s.yaw - c.by });
      case 'up': return go({ ...here, z: s.z + c.by });
      case 'down': return go({ ...here, z: s.z - c.by });
      case 'forward': return go({ ...here, r: s.r + c.by });
      case 'back': return go({ ...here, r: s.r - c.by });
      case 'wave': { const y = Math.max(-60, Math.min(60, s.yaw)), a = [{ yaw: y, r: 100, z: 215 }]; for (let i = 0; i < 2; i++) a.push({ yaw: y + 20, r: 100, z: 215 }, { yaw: y - 20, r: 100, z: 215 }); a.push({ yaw: y, r: 100, z: 215 }); return { steps: a.map(move) }; }
      case 'save': return { save: c.n };
      case 'spot': return spots[c.n] ? { steps: [move({ ...spots[c.n] })] } : { error: 'empty' };
      case 'pick': case 'place': {
        const r = Math.max(114, Math.min(140, s.r)), low = { yaw: s.yaw, r, z: 127 }, high = { yaw: s.yaw, r, z: 175 };
        return c.cmd === 'pick' ? { steps: [move(high), grip(100), move(low), grip(0), move(high)] } : { steps: [move(high), move(low), grip(100), move(high)] };
      }
    }
    return { error: 'unknown' };
  }
  const api = { parse, plan, clip, allowed, HOME };
  if (typeof module !== 'undefined') module.exports = api; else g.Arm = api;
})(typeof window !== 'undefined' ? window : globalThis);
