/** Rev 11 milestone 19, F114: what is fetched next, how many at once, and that nothing asked for is lost. */
import { createLine, createLoadOrder, nextImage, type Look, type PaneNow } from './loadOrder';

const stack = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name}${i}`);
const pane = (ids: string[], at = 0, way: 1 | -1 = 1): PaneNow => ({ ids, at, way });

describe('what comes next', () => {
  const inOrder = (reading: Parameters<typeof nextImage>[0], n: number) => {
    const taken = new Set<string>();
    return Array.from({ length: n }, () => {
      const next = nextImage(reading, id => taken.has(id));
      taken.add(next?.id ?? '');
      return next?.id;
    });
  };
  const [today, prior] = [stack('t', 60), stack('p', 40)];

  it('what is on screen, then ahead of the way it is rolled and a few behind, and half as many of the pane beside', () => {
    const panes = [pane(today, 20), pane(prior, 10)];
    expect(inOrder({ panes, pages: [], asked: [] }, 14)).toEqual(
      't20 p10 t21 t22 t23 t24 t19 t25 p11 t26 t27 p12 t18 t28'.split(' ')
    );
    const back = [pane(today, 20, -1)];
    expect(inOrder({ panes: back, pages: [], asked: [] }, 6)).toEqual(
      't20 t19 t18 t17 t16 t21'.split(' ')
    );
  });
  it('the next pages’ first images soon, the list’s pictures after them, and all of the stacks in the end', () => {
    const reading = {
      panes: [pane(today)],
      pages: [stack('n', 9), stack('m', 9)],
      asked: [
        { id: 'list1', rank: 14 },
        { id: 'list2', rank: 16 },
      ],
    };
    const all = inOrder(reading, 75);
    const place = (id: string) => all.indexOf(id);
    expect([place('n0'), place('m0'), place('list1'), place('list2')]).toEqual([9, 12, 17, 20]);
    expect(place('n1')).toBeGreaterThan(place('t40'));
    // (of a page not turned to, six images at most)
    expect(all.filter(id => id?.startsWith('n'))).toHaveLength(6);
    expect(all.slice(0, 74).filter(Boolean)).toHaveLength(74);
    expect(all[74]).toBeUndefined();
  });
});

/** A line that everything on its way shares, and the clock with it. */
function bench({
  mbit = 50,
  wait = 90,
  kb = 500,
  ends = (_id: string): 'there' | 'failed' | 'refused' => 'there',
} = {}) {
  let t = 0;
  const timers: Array<[at: number, run: () => void]> = [];
  const live = new Map<string, { starts: number; left: number; size: number }>();
  const there = new Map<string, number>();
  const sent: string[] = [];
  let look: Look | null = { panes: [], pages: [] };
  let held = false;
  let most = 0;
  const go = (id: string) => () => {
    sent.push(id);
    live.set(id, { starts: t + wait, left: kb * 1000, size: kb * 1000 });
    most = Math.max(most, live.size);
  };
  const order = createLoadOrder({
    look: () => look,
    isLoaded: id => there.has(id),
    load: id => order.add(id, { send: go(id), type: 'prefetch', priority: 0 }),
    isHeld: () => held,
    now: () => t,
    soon: run => timers.push([t, run]),
    later: (run, ms) => timers.push([t + ms, run]),
  });
  const pass = (ms: number) => {
    for (const end = t + ms; t < end; t += 10) {
      for (let k = timers.findIndex(([at]) => at <= t); k >= 0; ) {
        timers.splice(k, 1)[0][1]();
        k = timers.findIndex(([at]) => at <= t);
      }
      const running = [...live].filter(([, x]) => x.starts <= t);
      for (const [id, x] of running) {
        x.left -= ((mbit * 1e6) / 8 / 1000) * (10 / running.length);
        if (Math.round(t / 10) % 5 === 0 || x.left <= 0) {
          order.progress(id, x.size - Math.max(0, x.left));
        }
        if (x.left <= 0) {
          live.delete(id);
          const how = ends(id);
          if (how === 'there') {
            there.set(id, t);
          }
          order.ended(id, how === 'refused');
        }
      }
    }
  };
  return {
    order,
    pass,
    sent,
    there,
    live,
    now: () => t,
    most: () => most,
    see: (next: Look | null) => {
      look = next;
      order.kick();
    },
    hold: (is: boolean) => void (held = is),
    ask: (id: string, type = 'interaction', priority = 5) =>
      order.add(id, { send: go(id), type, priority }),
  };
}

describe('how much at once', () => {
  const LINES: Array<[name: string, mbit: number, wait: number, kb: number, slower: number]> = [
    ['an office', 200, 30, 500, 1.15],
    ['a home', 50, 90, 500, 1.1],
    ['a slow line', 10, 120, 500, 1.1],
    ['answers long in coming', 50, 400, 500, 1.15],
    ['the same with small images', 50, 400, 80, 2],
  ];
  const alone = (mbit: number, wait: number, kb: number, n = 1) => wait + (n * kb * 8) / mbit;

  it.each(LINES)('%s is kept busy', (_, mbit, wait, kb, slower) => {
    const b = bench({ mbit, wait, kb });
    b.see({ panes: [pane(stack('t', 200))], pages: [] });
    while (b.there.size < 200 && b.now() < 300_000) {
      b.pass(20);
    }
    expect(b.now()).toBeLessThan(slower * alone(mbit, wait, kb, 200));
  });
  it.each(LINES)('%s: an image jumped to hardly waits for the others', (_, mbit, wait, kb) => {
    const b = bench({ mbit, wait, kb });
    const today = stack('t', 2000);
    const waits = [300, 900, 1500, 700, 1200].map(at => {
      b.pass(1700);
      const from = b.now();
      b.see({ panes: [pane(today, at)], pages: [] });
      while (!b.there.has(`t${at}`) && b.now() < from + 9000) {
        b.pass(10);
      }
      return b.now() - from;
    });
    const mean = waits.reduce((sum, x) => sum + x, 0) / waits.length;
    expect(mean).toBeLessThan(alone(mbit, wait, kb, 2) + 200);
  });
  it('a line that gets slower is known for it', () => {
    let t = 0;
    const line = createLine(() => t);
    // (images of half a megabyte, one after the other, each in so many quarters of a second)
    const comes = (id: string, quarters: number) => {
      line.sent(id);
      for (let k = 1; k <= quarters; k++) {
        t += 250;
        line.progress(id, (500_000 * k) / quarters);
      }
      line.ended(id);
    };
    const many = ['x', 'y', 'z'];
    Array.from({ length: 9 }, (_, i) => comes(`fast${i}`, 1));
    many.forEach(id => line.sent(id));
    expect(line.hasRoom(many.slice(0, 1))).toBe(true);
    Array.from({ length: 4 }, (_, i) => comes(`slow${i}`, 4));
    expect(line.hasRoom(many.slice(0, 1))).toBe(false);
  });
});

describe('the reader at work', () => {
  it('what is on screen goes at once and alone; the rest waits for it', () => {
    const b = bench({ mbit: 10 });
    const today = stack('t', 200);
    b.see({ panes: [pane(today)], pages: [] });
    b.pass(3000);
    b.see({ panes: [pane(today, 150)], pages: [] });
    b.pass(20);
    expect(b.sent.at(-1)).toBe('t150');
    const before = b.sent.length;
    b.pass(300);
    expect(b.sent).toHaveLength(before);
    b.pass(1500);
    expect(b.there.has('t150')).toBe(true);
    expect(b.sent.slice(before, before + 2)).toEqual(['t151', 't152']);
  });
  it('rolled faster than the line, the newest image is asked for, not each one passed', () => {
    const b = bench({ mbit: 10 });
    const today = stack('t', 200);
    b.see({ panes: [pane(today)], pages: [] });
    b.pass(500);
    for (let at = 1; at <= 60; at++) {
      b.see({ panes: [pane(today, at)], pages: [] });
      b.ask(`t${at}`);
      b.pass(120);
    }
    const stopped = b.now();
    b.pass(1200);
    expect(b.there.get('t60')! - stopped).toBeLessThan(1000);
    expect(b.there.size).toBeLessThan(30);
    // and every one of those passed comes in its turn
    b.pass(150_000);
    expect(b.there.size).toBe(200);
  });
  it('until the first image is drawn, what is on screen goes alone', () => {
    const b = bench();
    b.hold(true);
    b.see({ panes: [pane(stack('t', 20)), pane(stack('p', 20))], pages: [stack('n', 3)] });
    b.ask('picture', 'thumbnail', -5);
    b.pass(2000);
    expect(b.sent).toEqual(['t0', 'p0']);
    b.hold(false);
    b.pass(400);
    expect(b.sent.length).toBeGreaterThan(3);
  });
  it('the first image of all comes alone, and the other panes’ as soon as the line is known', () => {
    const b = bench({ mbit: 10 });
    b.hold(true);
    b.see({ panes: [pane(stack('t', 20)), pane(stack('p', 20)), pane(stack('q', 20))], pages: [] });
    b.pass(530);
    // (120 ms until its answer begins, and its bytes take 400)
    expect([...b.there.keys()]).toEqual(['t0']);
    b.pass(900);
    expect(b.there.size).toBe(3);
  });
  it('an answer that is long in coming does not keep the others waiting', () => {
    const b = bench({ mbit: 50, wait: 3000 });
    b.hold(true);
    b.see({ panes: ['t', 'p', 'q', 'r'].map(name => pane(stack(name, 9))), pages: [] });
    b.pass(1600);
    expect(b.sent).toEqual(['t0', 'p0', 'q0', 'r0']);
  });
  it('the next pages’ first images, and then the list’s pictures, before what is far', () => {
    const b = bench({ mbit: 10 });
    b.ask('list', 'thumbnail', -5);
    b.see({ panes: [pane(stack('t', 60))], pages: [stack('n', 9), stack('m', 9)] });
    b.pass(60_000);
    const order = ['t6', 'n0', 'm0', 'list', 't30', 'n1'].map(id => b.sent.indexOf(id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it('a pane’s image goes at once though it is not on the grid yet, the newest first; left behind, it waits', () => {
    const b = bench({ mbit: 10 });
    b.see({ panes: [pane(stack('t', 60))], pages: [] });
    stack('pane', 12).forEach(id => b.ask(id));
    b.ask('3D', 'interaction', 10);
    b.pass(60_000);
    const place = (id: string) => b.sent.indexOf(id);
    // (each takes half a second, and two seconds later the reader has gone on)
    expect(b.sent.slice(0, 4)).toEqual(['t0', 'pane11', 'pane10', 'pane9']);
    expect(place('pane0')).toBeGreaterThan(place('t40'));
    // the 3D view reads its series after what is near, and before what is far
    expect(place('3D')).toBeGreaterThan(place('t12'));
    expect(place('3D')).toBeLessThan(place('t30'));
  });
  it('all of a volume in the order asked; of the small pictures one waited for first, then those in view', () => {
    const b = bench({ mbit: 10 });
    const volume = stack('v', 5);
    const places: Record<string, 'now' | 'soon'> = { scout: 'now', list2: 'soon' };
    b.see({ panes: [], pages: [], volumes: [volume], placeOf: id => places[id] });
    ['list1', 'list2', 'scout'].forEach(id => b.ask(id, 'thumbnail', -5));
    ['v3', 'v0', 'v4', 'v1', 'v2'].forEach(id => b.ask(id, 'prefetch', 0));
    b.pass(9000);
    expect(b.sent.filter(id => id !== 'scout')).toEqual('v3 v0 v4 v1 v2 list2 list1'.split(' '));
    expect(b.sent.indexOf('scout')).toBeLessThan(4);
  });
});

describe('nothing is lost', () => {
  it('at random: rolled, turned, asked for twice, failing; every request is sent once and every image on screen is there', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 12; round++) {
      const b = bench({ mbit: [3, 20, 120][rnd(3)], kb: 200 });
      const stacks = ['a', 'b', 'c', 'd'].map(name => stack(name, 30 + rnd(40)));
      const asked = new Map<string, number>();
      const ask = (id: string, type: string, priority: number) => {
        if (!b.there.has(id) && !asked.has(id) && !b.live.has(id)) {
          asked.set(id, (asked.get(id) ?? 0) + 1);
          b.ask(id, type, priority);
        }
      };
      let panes = [pane(stacks[0]), pane(stacks[1])];
      for (let step = 0; step < 60; step++) {
        const what = rnd(10);
        if (what === 0) {
          panes = [pane(stacks[rnd(4)]), pane(stacks[rnd(4)])];
        } else if (what < 8) {
          panes = panes.map(p => pane([...p.ids], Math.min(p.ids.length - 1, p.at + rnd(4))));
        } else {
          ask(`list${rnd(9)}`, 'thumbnail', -5);
          ask(stacks[rnd(4)][rnd(30)], 'interaction', 10);
        }
        b.see({ panes, pages: [stacks[rnd(4)]] });
        panes.forEach(p => ask(p.ids[p.at], 'interaction', 5));
        b.pass(rnd(400));
      }
      b.pass(400_000);
      for (const [id] of asked) {
        expect([id, b.there.has(id)]).toEqual([id, true]);
      }
      expect(new Set(b.sent).size).toBe(b.sent.length);
      panes.forEach(p => expect(p.ids.every(id => b.there.has(id))).toBe(true));
      expect(b.order.counts()).toMatchObject({ waiting: 0, onTheirWay: 0 });
    }
  });
  it('an image near the reader that failed is asked for again by itself, ever later; one far away is not', () => {
    let broken = true;
    const isBroken = (id: string) => broken && (id === 't0' || id === 't50');
    const b = bench({ mbit: 200, ends: id => (isBroken(id) ? 'failed' : 'there') });
    b.see({ panes: [pane(stack('t', 60))], pages: [] });
    const times = (id: string) => b.sent.filter(sent => sent === id).length;
    b.pass(7000);
    expect(b.there.size).toBe(58);
    expect(times('t0')).toBe(1);
    b.pass(53_000);
    // (8, 16 and 32 seconds later)
    expect(times('t0')).toBe(4);
    b.pass(600_000);
    expect(times('t0')).toBeLessThan(10);
    expect(times('t50')).toBe(1);
    broken = false;
    b.pass(301_000);
    expect(b.there.has('t0')).toBe(true);
    // rolled to, it is asked for like any other
    b.see({ panes: [pane(stack('t', 60), 49)], pages: [] });
    b.pass(2000);
    expect(b.there.has('t50')).toBe(true);
  });
  it('with no room in the cache the images near the reader are not fetched without end', () => {
    const b = bench({ mbit: 200 });
    b.see({ panes: [pane(stack('t', 60))], pages: [] });
    // (each comes, and none can be kept)
    for (let s = 0; s < 600; s++) {
      b.pass(1000);
      b.there.clear();
    }
    expect(b.sent.length).toBeLessThan(60 + 20 * 8);
  });
  it('one the archive refuses is not asked for again by itself, and is when a pane asks', () => {
    const b = bench({ mbit: 200, ends: id => (id === 't0' ? 'refused' : 'there') });
    b.see({ panes: [pane(stack('t', 9))], pages: [] });
    b.pass(60_000);
    expect(b.sent.filter(id => id === 't0')).toHaveLength(1);
    b.ask('t0');
    b.pass(1000);
    expect(b.sent.filter(id => id === 't0')).toHaveLength(2);
  });
  it('answers that never come stand in nobody’s way for long', () => {
    const b = bench({ mbit: 10 });
    const today = stack('t', 30);
    b.see({ panes: [pane(today)], pages: [] });
    b.pass(50);
    // (their answers are lost)
    b.live.forEach(x => (x.starts = Infinity));
    b.pass(60_000);
    expect(b.there.size).toBeGreaterThan(20);
  });
  it('the case left: what still waits is dropped, the next one has the line, and its images may be asked for anew', () => {
    const b = bench({ mbit: 10 });
    b.see({ panes: [pane(stack('t', 90))], pages: [] });
    b.ask('picture', 'thumbnail', -5);
    b.ask('both', 'thumbnail', -5);
    b.pass(3000);
    const before = b.sent.length;
    b.order.left();
    expect(b.order.counts().waiting).toBe(0);
    b.see({ panes: [pane(stack('n', 9))], pages: [] });
    b.ask('both', 'thumbnail', -5);
    b.pass(60_000);
    expect(b.sent.slice(before).sort()).toEqual([...stack('n', 9), 'both'].sort());
  });
  it('a case come back to, its images gone from the cache by then, is fetched like a new one', () => {
    const b = bench({ mbit: 200 });
    const see = () => b.see({ panes: [pane(stack('t', 60))], pages: [] });
    see();
    b.pass(5000);
    b.order.left();
    b.there.clear();
    see();
    b.pass(5000);
    expect(b.there.size).toBe(60);
  });
});
