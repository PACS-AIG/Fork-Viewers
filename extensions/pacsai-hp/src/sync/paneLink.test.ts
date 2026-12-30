/**
 * Rev 11 milestone 19, PR 2 (F110; docs/rev11/m19-viewer-compare.md §11): how two exams roll together. One made-up body
 * cut by several scans, so the same place is known in each.
 */
import {
  askLink,
  BY_HAND,
  COMPARE_LINK,
  endCompared,
  follow,
  forgetLinks,
  goesAlone,
  holdLinks,
  linedLevel,
  linkedPanes,
  linkMarkOf,
  linksOnScreen,
  offerLinks,
  openCompared,
  panesChanged,
  pressLink,
  restoreLinks,
  setLinkHost,
  subscribeLinks,
  type Pane,
} from './paneLink';
import { cut, images, type Cut } from './__fixtures__/stacks';
import { setMetadataReader } from './stackPlaces';

const PAGE = '@pacsai/compareCT-scroll-ax-0';
const ALL = '@pacsai/allInOne-allinone-scroll';
// Today: 60 slices of 3 mm from body height 190. The prior: 64 of 5 mm from 196, its own space 1,000 mm lower.
const today: Cut = { study: 'T', series: 'T.ax', space: 'ST', count: 60, step: 3, top: 190 };
const prior: Cut = {
  study: 'P',
  series: 'P.ax',
  space: 'SP',
  count: 64,
  step: 5,
  top: 196,
  shift: [12, -8, -1000],
};
const height = (c: Cut, i: number) => c.top - i * c.step;

let screen: Array<{
  viewportId: string;
  link: string;
  anyPlane: boolean;
  plane?: string;
  ids: string[];
  index: number;
}> = [];
const show = (panes: Array<[string, string, Cut[], number?, boolean?]>) => {
  screen = panes.map(([viewportId, link, cuts, index = 0, anyPlane = false]) => ({
    viewportId,
    link,
    anyPlane,
    plane: cuts[0].placeless ? undefined : (cuts[0].plane ?? 'ax'),
    ids: cuts.flatMap(cut),
    index,
  }));
};
const pane = (id: string): Pane => {
  const { viewportId, ids, index } = screen.find(p => p.viewportId === id)!;
  return { viewportId, ids, index };
};
const about = (from: Pane, to: Pane) =>
  Math.round((from.index / (from.ids.length - 1)) * (to.ids.length - 1));
/** One pane rolled to an image; the other goes along. */
const roll = (id: string, index: number, other: string) => {
  const [a, b] = [id, other].map(x => screen.find(p => p.viewportId === x)!);
  a.index = index;
  const together = linkedPanes().some(({ panes }) =>
    [id, other].every(x => panes.some(p => p.viewportId === x))
  );
  if (a.link === BY_HAND && !together) {
    return b.index;
  }
  const to = follow(a.link, pane(id), pane(other), about(pane(id), pane(other)), a.anyPlane);
  b.index = to ?? b.index;
  return b.index;
};
const alone = (id: string, index: number) => {
  screen.find(p => p.viewportId === id)!.index = index;
};
const marks = () => screen.map(p => linkMarkOf(p.viewportId));

beforeEach(() => {
  setMetadataReader(images.read);
  setLinkHost({
    panes: () => screen,
    pane: id => (screen.some(p => p.viewportId === id) ? pane(id) : null),
    isPrior: study => !['T', 'S1', 'S2'].includes(study),
    inOnePlane: (...panes) => {
      const [x, y] = panes.map(it => screen.find(p => p.viewportId === it.viewportId)?.plane);
      return x !== undefined && x === y;
    },
    about,
    send: alone,
  });
  offerLinks(true);
  forgetLinks();
  show([
    ['t', PAGE, [today], 29],
    ['p', PAGE, [prior], 30],
  ]);
});
afterEach(() => offerLinks(false));

describe('as a page opens', () => {
  it('the two are linked by their place in the scan, and say so', () => {
    expect(marks()).toEqual(['about', 'about']);
    expect(roll('t', 59, 'p')).toBe(63);
    expect(roll('t', 0, 'p')).toBe(0);
  });
  it('off, they are linked as ever and say nothing', () => {
    offerLinks(false);
    expect(marks()).toEqual([null, null]);
    expect(roll('t', 59, 'p')).toBe(63);
    pressLink('t');
    expect(askLink('unlink')).toBeNull();
    offerLinks(true);
    expect(marks()).toEqual(['about', 'about']);
  });
  it('one exam’s own panes are no link of two exams', () => {
    show([
      ['a', PAGE, [today], 3],
      ['b', PAGE, [today], 3],
    ]);
    expect(marks()).toEqual([null, null]);
    askLink('unlink');
    expect(roll('a', 20, 'b')).toBe(20);
  });
  it('a single picture, and planes with no level in common, are not linked', () => {
    show([
      ['t', PAGE, [today], 3],
      ['p', PAGE, [{ ...prior, count: 1 }]],
    ]);
    expect(marks()).toEqual([null, null]);
    show([
      ['t', PAGE, [{ ...today, plane: 'cor' }], 3],
      ['p', PAGE, [{ ...prior, plane: 'sag' }], 7],
    ]);
    expect(marks()).toEqual([null, null]);
    expect(roll('t', 20, 'p')).toBe(7);
  });
});

describe('a patient who lay turned from one exam to the other', () => {
  const COR = '@pacsai/compareCT-scroll-cor-0';
  const turned = (link: string, x: Cut, y: Cut, at = [29, 31]) =>
    show([
      ['t', link, [x], at[0]],
      ['p', link, [y], at[1]],
    ]);
  /** The two rolled apart, then to one place, and linked there. */
  const linedUpAt = (t: number, p: number) => {
    askLink('unlink');
    alone('t', t);
    alone('p', p);
    expect(askLink('link')).toBe('linked');
  };
  const coronals = { plane: 'cor' as const, count: 40, step: 5, top: 100 };
  it.each([
    [
      'a head bent back, then forward: axials 48 degrees apart',
      PAGE,
      { nod: -30 },
      { nod: 18 },
      {},
    ],
    ['turned to the side: coronals 77 degrees apart', COR, {}, { turn: 77 }, coronals],
    [
      'to one side, then to the other: coronals 110 degrees apart',
      COR,
      { turn: -55 },
      { turn: 55 },
      coronals,
    ],
    ['both, 34 degrees', PAGE, { nod: 12, turn: -20 }, { nod: -22, turn: 25 }, {}],
    ['not at all in this plane: axials straight to the scanner', PAGE, {}, { turn: 40 }, {}],
  ])('%s: lined up, each goes as far along its own slices', (_what, link, lay, lies, plane) => {
    const [x, y] = [
      { ...today, ...plane, lying: lay },
      { ...prior, ...plane, lying: lies, count: 64 },
    ];
    turned(link, x, y);
    expect(marks()).toEqual(['about', 'about']);
    // today's 30th image and the prior's 31st show one place
    linedUpAt(29, 30);
    expect(marks()).toEqual(['here', 'here']);
    const off = (i: number, j: number) => Math.abs((30 - j) * y.step - (29 - i) * x.step);
    for (const i of [0, 7, 15, 34, 39]) {
      expect(off(i, roll('t', i, 'p'))).toBeLessThanOrEqual(y.step / 2);
    }
    for (const j of [16, 30, 35]) {
      expect(off(roll('p', j, 't'), j)).toBeLessThanOrEqual(x.step / 2);
    }
  });
  it('so they do on another page of that plane, though its slices are cut at another angle', () => {
    // lined up on axials straight to the scanner; then those along each head's own line, 63 degrees apart
    turned(PAGE, today, prior);
    linedUpAt(29, 18);
    const [x, y] = [
      { ...today, series: 'T.oblique', lying: { nod: 26 } },
      { ...prior, series: 'P.oblique', lying: { nod: -37 } },
    ];
    // (with its pictures turned over or not)
    for (const over of [false, true]) {
      turned(PAGE, { ...x, over }, y);
      const [from, to] = [roll('t', 20, 'p'), roll('t', 50, 'p')];
      expect(marks()).toEqual(['here', 'here']);
      expect(Math.abs((to - from) * y.step - 30 * x.step)).toBeLessThanOrEqual(y.step);
    }
  });
  it('by hand and in a comparison they can be lined up as well', () => {
    for (const link of [BY_HAND, COMPARE_LINK]) {
      turned(link, { ...today, lying: { nod: -30 } }, { ...prior, lying: { nod: 18 } });
      expect(marks()).toEqual(['apart', 'apart']);
      expect(roll('t', 50, 'p')).toBe(31);
      linedUpAt(29, 18);
      expect(roll('t', 39, 'p')).toBe(24);
    }
  });
  it('angled to each disc as well: what a layout joins goes by about alone, whatever was lined up elsewhere', () => {
    // 48 degrees, and the prior not cut in one go
    const angled = () => {
      turned(PAGE, { ...today, lying: { nod: -30 } }, prior);
      screen[1].ids = [18, 22, 26].flatMap(nod => cut({ ...prior, count: 20, lying: { nod } }));
    };
    turned(PAGE, { ...today, lying: { nod: -30 } }, { ...prior, lying: { nod: 18 } });
    linedUpAt(29, 18);
    expect(marks()).toEqual(['here', 'here']);
    angled();
    expect(marks()).toEqual(['about-only', 'about-only']);
    expect([roll('t', 59, 'p'), roll('t', 0, 'p'), roll('p', 59, 't')]).toEqual([59, 0, 59]);
    expect(linedLevel(pane('t').ids, 40, pane('p').ids)).toBeNull();
    forgetLinks();
    expect(askLink('link')).toBe('about');
    goesAlone('p', 40);
    expect(marks()).toEqual(['about-only', 'about-only']);
    pressLink('p');
    expect(marks()).toEqual(['apart-about', 'apart-about']);
    expect(askLink('unlink')).toBe('already');
    expect(roll('t', 10, 'p')).toBe(59);
    pressLink('t');
    expect(marks()).toEqual(['about-only', 'about-only']);
    expect(pane('p').index).toBe(about(pane('t'), pane('p')));
    screen.forEach(p => (p.link = BY_HAND));
    expect(marks()).toEqual([null, null]);
  });
  it('across each other: no link, whatever they are called', () => {
    for (const link of [PAGE, BY_HAND, COMPARE_LINK]) {
      turned(link, today, { ...prior, lying: { nod: 85 } });
      expect(marks()).toEqual([null, null]);
      expect(roll('t', 50, 'p')).toBe(31);
    }
  });
  it('not of one plane by name: no link', () => {
    turned(PAGE, { ...today, lying: { nod: -30 } }, { ...prior, lying: { nod: 18 } });
    screen[1].plane = 'cor';
    expect(marks()).toEqual([null, null]);
    expect(roll('t', 50, 'p')).toBe(31);
  });
});

describe('ended', () => {
  it('each rolls alone, both ways, on the next pages too', () => {
    pressLink('p');
    expect(marks()).toEqual(['apart', 'apart']);
    expect(roll('t', 50, 'p')).toBe(30);
    expect(roll('p', 3, 't')).toBe(50);
    show([
      ['t', '@pacsai/compareCT-scroll-cor-0', [{ ...today, plane: 'cor', series: 'T.cor' }], 5],
      ['p', '@pacsai/compareCT-scroll-cor-0', [{ ...prior, plane: 'cor', series: 'P.cor' }], 9],
    ]);
    expect(marks()).toEqual(['apart', 'apart']);
    expect(roll('t', 50, 'p')).toBe(9);
  });
  it('by the key or the word, for every link on screen', () => {
    show([
      ['t1', 'g1', [today]],
      ['p1', 'g1', [prior]],
      ['t2', 'g2', [{ ...today, study: 'T2', series: 'T2.ax' }]],
      ['p2', 'g2', [{ ...prior, study: 'P2', series: 'P2.ax' }]],
    ]);
    pressLink('t1');
    expect(marks()).toEqual(['apart', 'apart', 'about', 'about']);
    expect([linksOnScreen(), askLink('toggle'), linksOnScreen()]).toEqual([
      'linked',
      'apart',
      'apart',
    ]);
    expect(marks()).toEqual(['apart', 'apart', 'apart', 'apart']);
    expect(askLink('toggle')).toBe('linked');
    expect(marks()).toEqual(['here', 'here', 'here', 'here']);
  });
});

describe('lined up', () => {
  /** Each on the lesion's own height, 104 mm. */
  const lineUp = () => {
    pressLink('t');
    alone('t', 29); // 103 mm
    alone('p', 18); // 106 mm
    pressLink('t');
  };
  it('they roll together in millimetres, whichever is rolled, over the whole scan', () => {
    lineUp();
    expect(marks()).toEqual(['here', 'here']);
    for (let i = 0; i < 60; i++) {
      const j = roll('t', i, 'p');
      const off = height(prior, j) - (height(today, i) + 3);
      expect(Math.abs(off)).toBeLessThanOrEqual(2.5);
    }
    for (let j = 0; j < 64; j++) {
      const i = roll('p', j, 't');
      const want = height(prior, j) - 3;
      const ends = [height(today, 0), height(today, 59)];
      const nearest = Math.min(ends[0], Math.max(ends[1], want));
      expect(Math.abs(height(today, i) - nearest)).toBeLessThanOrEqual(1.5);
    }
  });
  it('there and back is the same two images', () => {
    lineUp();
    for (const far of [0, 59, 12, 41]) {
      roll('t', far, 'p');
      expect(roll('t', 29, 'p')).toBe(18);
    }
  });
  it('the scan that has ended says so, and is together again when the other comes back', () => {
    lineUp();
    // the prior goes on 100 mm below today's last image
    expect(roll('p', 60, 't')).toBe(59);
    expect(marks()).toEqual(['ended', 'here']);
    expect(roll('p', 18, 't')).toBe(29);
    expect(marks()).toEqual(['here', 'here']);
  });
  it('asked for again, the line-up stands: past the end of one too', () => {
    lineUp();
    roll('p', 60, 't');
    expect(askLink('link')).toBe('already');
    expect(roll('p', 18, 't')).toBe(29);
  });
  it('is made only of two that were apart: “link the images” of two linked by about lines up nothing', () => {
    expect(askLink('link')).toBe('already');
    expect(marks()).toEqual(['about', 'about']);
    expect(askLink('unlink')).toBe('apart');
    expect(askLink('unlink')).toBe('already');
    expect(askLink('link')).toBe('linked');
    expect(marks()).toEqual(['here', 'here']);
  });
  it('axials angled to the discs are the scan’s own, each at its level', () => {
    // five discs of five slices: the lowest tilted 28 degrees today and 32 in the prior, its middle ones not at all
    const discs = (scan: Cut, last: number) =>
      [-8, -4, 0, 12, last].flatMap((tilt, i) =>
        cut({ ...scan, count: 5, step: 4, top: 100 - i * 40, tilt })
      );
    screen = [
      { viewportId: 't', link: PAGE, anyPlane: false, ids: discs(today, 28), index: 12 },
      { viewportId: 'p', link: PAGE, anyPlane: false, ids: discs(prior, 32), index: 12 },
    ];
    pressLink('t');
    pressLink('t');
    expect([10, 14, 20, 22, 24].map(i => roll('t', i, 'p'))).toEqual([10, 14, 20, 22, 24]);
    expect(marks()).toEqual(['here', 'here']);
    // and there they can be lined up anew
    pressLink('t');
    expect(marks()).toEqual(['apart', 'apart']);
    alone('p', 23);
    pressLink('t');
    expect(roll('t', 23, 'p')).toBe(22);
  });
  it('and beside a scan cut in one go, at another angle, the same level of the patient', () => {
    const discs = [-8, -4, 0, 12, 28].flatMap((tilt, i) =>
      cut({ ...today, count: 5, step: 4, top: 180 - i * 45, tilt })
    );
    screen = [
      { viewportId: 't', link: PAGE, anyPlane: false, ids: discs, index: 0 },
      { viewportId: 'p', link: PAGE, anyPlane: false, ids: cut({ ...prior, tilt: 20 }), index: 3 },
    ];
    const level = (i: number) => 180 - Math.floor(i / 5) * 45 - (i % 5) * 4;
    pressLink('t');
    pressLink('t');
    for (const i of [7, 12, 17, 22]) {
      const off = height(prior, roll('t', i, 'p')) - (level(i) + height(prior, 3) - level(0));
      expect(Math.abs(off)).toBeLessThanOrEqual(2.5);
    }
  });
  it.each(['in turn', 'one after the other'])('of two echoes, %s, the same one', how => {
    const echoes = (scan: Cut) => {
      const [first, second] = [1, 2].map(echo => cut({ ...scan, step: 4, count: 12, echo }));
      return how === 'in turn' ? first.flatMap((id, i) => [id, second[i]]) : [...first, ...second];
    };
    const at = (level: number, echo: number) =>
      how === 'in turn' ? 2 * level + echo : 12 * echo + level;
    screen = [
      { viewportId: 't', link: PAGE, anyPlane: false, ids: echoes(today), index: at(5, 0) },
      { viewportId: 'p', link: PAGE, anyPlane: false, ids: echoes(prior), index: at(8, 0) },
    ];
    pressLink('t');
    pressLink('t');
    for (const [level, echo] of [
      [2, 0],
      [2, 1],
      [6, 1],
      [0, 1],
    ]) {
      expect(roll('t', at(level, echo), 'p')).toBe(at(level + 3, echo));
    }
  });
  it('ended and made again, it is from where they stand now', () => {
    lineUp();
    pressLink('p');
    alone('p', 20);
    pressLink('p');
    expect(roll('t', 34, 'p')).toBe(23);
  });
  it.each([
    ['numbered from the other end', { ...prior, up: true }],
    ['with its images turned over', { ...prior, over: true }],
  ])('a prior %s goes the same way, as far', (_what, other: Cut) => {
    const at = (h: number) =>
      other.up ? Math.round((h - (other.top - 63 * 5)) / 5) : Math.round((other.top - h) / 5);
    show([
      ['t', PAGE, [today], 29],
      ['p', PAGE, [other], at(106)],
    ]);
    pressLink('t');
    pressLink('t');
    for (const i of [5, 15, 29, 45, 59]) {
      const want = height(today, i) + 3;
      const j = roll('t', i, 'p');
      const got = other.up ? other.top - (63 - j) * 5 : other.top - j * 5;
      expect(Math.abs(got - want)).toBeLessThanOrEqual(2.5);
    }
  });
  it('slices tilted 15 degrees in a body that lay as before are off by no more than the tilt takes: 3.5 mm in 100', () => {
    show([
      ['t', PAGE, [today], 29],
      ['p', PAGE, [{ ...prior, tilt: 15 }], 18],
    ]);
    pressLink('t');
    pressLink('t');
    for (const i of [0, 15, 29, 45, 59]) {
      const off = height(prior, roll('t', i, 'p')) - (height(today, i) + 3);
      expect(Math.abs(off)).toBeLessThanOrEqual(2.6 + 0.036 * Math.abs(i - 29) * 3);
    }
  });
  it('a gap, and a picture out of place, are not taken for the level', () => {
    // a planning picture first, far below; and none of its own from 20 to 24
    const holed = cut(prior).filter((_, i) => i < 20 || i > 24);
    const stray = cut({ ...prior, count: 1, top: 16.5 - 400 });
    const ids = [...stray, ...holed];
    screen[1] = { ...screen[1], ids, index: 19 };
    pressLink('t');
    alone('t', 29);
    pressLink('t');
    // 193 mm: its own image at 191, the one after the picture out of place and that at 196
    expect(roll('t', 0, 'p')).toBe(2);
    // 85 mm, in the gap: the nearer of 101 and 71
    expect(roll('t', 36, 'p')).toBe(21);
    expect(roll('t', 59, 'p')).toBe(32);
  });
});

describe('a scan that begins with a planning picture, across its own plane (two of dev’s cases)', () => {
  const COR = '@pacsai/compareCT-scroll-cor-0';
  const cor = { plane: 'cor' as const, count: 40, step: 5, top: 100 };
  const scout: Cut = { ...prior, series: 'P.cor', count: 1, top: -1 };
  /** The prior's coronals run the other way: as far down as today's last one is its first picture, the planning one. */
  const near = (i: number) => 40 - Math.round((i / 39) * 40);
  const send = (i: number) => {
    alone('t', i);
    return follow(COR, pane('t'), pane('p'), near(i));
  };
  beforeEach(() =>
    show([
      ['t', COR, [{ ...today, ...cor, series: 'T.cor' }], 20],
      ['p', COR, [scout, { ...prior, ...cor, series: 'P.cor', up: true }], 20],
    ])
  );
  it('goes along to today’s very last image, by about and lined up', () => {
    expect(marks()).toEqual(['about', 'about']);
    expect(send(39)).toBe(0);
    pressLink('t');
    alone('t', 20);
    pressLink('t');
    // both 20th from the front: the last of today's is the first of the prior's own
    expect([send(38), send(39)]).toEqual([2, 1]);
    alone('p', 1);
    expect(marks()).toEqual(['here', 'here']);
    // a level the planning picture's own middle is at is not its
    expect(send(20)).toBe(20);
  });
  it('on that picture the two are at no level: about, and nothing is lined up by it', () => {
    pressLink('t');
    pressLink('t');
    alone('p', 0);
    expect(marks()).toEqual(['about-only', 'about-only']);
    expect(follow(COR, pane('p'), pane('t'), 39)).toBe(39);
    pressLink('p');
    expect(marks()).toEqual(['apart-about', 'apart-about']);
    // linked from there it is by about, and the prior goes to where that is
    forgetLinks();
    pressLink('p');
    alone('t', 10);
    pressLink('p');
    expect(pane('p').index).toBe(about(pane('t'), pane('p')));
    expect(marks()).toEqual(['about', 'about']);
  });
});

describe('Alt held', () => {
  it('one moves by itself and the link goes on from there', () => {
    alone('p', 18);
    goesAlone('p', pane('p').index);
    expect(marks()).toEqual(['here', 'here']);
    expect(roll('t', 34, 'p')).toBe(21);
  });
  it('of two that are apart it links nothing', () => {
    pressLink('t');
    alone('p', 18);
    goesAlone('p', pane('p').index);
    expect(marks()).toEqual(['apart', 'apart']);
  });
});

describe('three in one link: today’s two windows with a prior between them', () => {
  beforeEach(() =>
    show([
      ['t1', PAGE, [today], 29],
      ['p', PAGE, [prior], 18],
      ['t2', PAGE, [today], 29],
    ])
  );
  const at = () => ['t1', 'p', 't2'].map(id => pane(id).index);
  it('one of today’s by itself with Alt: the prior stays, today’s other goes along', () => {
    for (let i = 30; i <= 35; i++) {
      alone('t1', i);
      goesAlone('t1', i);
    }
    expect([at(), marks()]).toEqual([
      [35, 18, 35],
      ['here', 'here', 'here'],
    ]);
  });
  it('the prior by itself: today’s two stay; and linked from where one stands, the other goes there', () => {
    alone('p', 22);
    goesAlone('p', 22);
    expect(at()).toEqual([29, 22, 29]);
    pressLink('p');
    alone('t1', 40);
    pressLink('t1');
    expect([at(), marks()]).toEqual([
      [40, 22, 40],
      ['here', 'here', 'here'],
    ]);
  });
});

describe('how far a line-up reaches', () => {
  beforeEach(() => {
    alone('p', 18);
    goesAlone('p', pane('p').index);
  });
  it('every page of the two exams in that plane, not another plane', () => {
    show([
      ['t', 'lung', [{ ...today, series: 'T.lung', step: 1, count: 180 }], 0],
      ['p', 'lung', [{ ...prior, series: 'P.lung', step: 2, count: 160 }], 0],
    ]);
    expect(marks()[0]).not.toBe('about');
    // 103 mm today is 106 mm in the prior
    expect(roll('t', 87, 'p')).toBe(45);
    show([
      ['t', 'cor', [{ ...today, series: 'T.cor', plane: 'cor' }], 10],
      ['p', 'cor', [{ ...prior, series: 'P.cor', plane: 'cor' }], 10],
    ]);
    expect(marks()).toEqual(['about', 'about']);
  });
  it('panes that change are looked at again, once for all that changed at once', () => {
    jest.useFakeTimers();
    const told = jest.fn();
    const stop = subscribeLinks(told);
    panesChanged();
    panesChanged();
    expect(told).not.toHaveBeenCalled();
    jest.runAllTimers();
    expect(told).toHaveBeenCalledTimes(1);
    offerLinks(false);
    told.mockClear();
    panesChanged();
    jest.runAllTimers();
    expect(told).not.toHaveBeenCalled();
    stop();
    jest.useRealTimers();
  });
  it('another prior starts at about; the first has its line-up again', () => {
    const first = screen;
    show([
      ['t', PAGE, [today], 29],
      ['p', PAGE, [{ ...prior, study: 'Q', series: 'Q.ax', space: 'SQ' }], 30],
    ]);
    expect(marks()).toEqual(['about', 'about']);
    screen = first;
    expect(marks()).toEqual(['here', 'here']);
  });
  it('a series in another space of the exam is not where it was lined up', () => {
    show([
      ['t', PAGE, [today], 29],
      ['p', PAGE, [{ ...prior, series: 'P.late', space: 'SP2' }], 30],
    ]);
    expect(marks()).toEqual(['about', 'about']);
  });
  it('a held place has it, and another case has nothing', () => {
    const held = holdLinks();
    pressLink('t');
    restoreLinks(held);
    expect(roll('t', 34, 'p')).toBe(21);
    forgetLinks();
    expect(marks()).toEqual(['about', 'about']);
  });
});

describe('the all-in-one', () => {
  const [soft, lung] = [today, { ...today, series: 'T.lung', step: 1, count: 180 }];
  const [soft2, lung2] = [prior, { ...prior, series: 'P.lung', step: 2, count: 160 }];
  const cor = { ...today, series: 'T.cor', plane: 'cor' as const };
  beforeEach(() =>
    show([
      ['t', ALL, [soft, lung, cor], 29, true],
      ['p', ALL, [soft2, lung2], 18, true],
    ])
  );
  it('the two series lined up stay opposite; another goes to the series the link comes to, at the level', () => {
    pressLink('t');
    pressLink('t');
    expect(marks()).toEqual(['here', 'here']);
    expect(roll('t', 34, 'p')).toBe(21);
    // today's lung at 103 mm: the link comes to the prior's lung series, and there to 106 mm
    const j = roll('t', 60 + 87, 'p');
    expect(j).toBe(64 + 45);
  });
  it('one rolled by itself into a plane not lined up: both say it is about, and are linked again back in theirs', () => {
    alone('t', 59);
    goesAlone('t', pane('t').index);
    expect(marks()).toEqual(['here', 'here']);
    alone('t', 60 + 180 + 3);
    goesAlone('t', pane('t').index);
    expect(marks()).toEqual(['about-only', 'about-only']);
    expect(roll('t', 59, 'p')).toBe(18);
    expect(marks()).toEqual(['here', 'here']);
  });
  it('a plane the prior does not have goes through it as ever', () => {
    pressLink('t');
    pressLink('t');
    expect(roll('t', 60 + 180 + 30, 'p')).toBe(about(pane('t'), pane('p')));
    expect(marks()).toEqual(['about-only', 'about-only']);
  });
});

describe('a comparison', () => {
  it('opens apart whatever its pages are, and its link goes with it', () => {
    alone('p', 18);
    goesAlone('p', pane('p').index);
    const page = screen;
    show([
      ['compare-today', COMPARE_LINK, [today], 29],
      ['compare-prior', COMPARE_LINK, [prior], 25],
    ]);
    expect(marks()).toEqual(['apart', 'apart']);
    expect(roll('compare-today', 40, 'compare-prior')).toBe(25);
    askLink('link');
    expect(marks()).toEqual(['here', 'here']);
    // another finding of the same two exams: apart again, its line-up not lost
    openCompared('T', 'P');
    expect(marks()).toEqual(['apart', 'apart']);
    expect(linedLevel(cut(today), 40, cut(prior))).toEqual({ index: 25, ended: false });
    endCompared();
    expect(linedLevel(cut(today), 29, cut(prior))).toEqual({ index: 18, ended: false });
    screen = page;
    expect(marks()).toEqual(['here', 'here']);
  });
  it('knows the level only where the reader has lined the two up', () => {
    expect(linedLevel(cut(today), 29, cut(prior))).toBeNull();
    alone('p', 18);
    goesAlone('p', pane('p').index);
    expect(linedLevel(cut(today), 59, cut({ ...prior, count: 20 }))?.ended).toBe(true);
    offerLinks(false);
    expect(linedLevel(cut(today), 29, cut(prior))).toBeNull();
  });
});

describe('two exams put beside each other by hand', () => {
  it('open apart, and can be linked; one exam’s own panes there stay out of it', () => {
    show([
      ['a', BY_HAND, [today], 29],
      ['b', BY_HAND, [prior], 18],
      ['c', BY_HAND, [{ ...today, series: 'T.cor', plane: 'cor' }], 5],
    ]);
    expect(marks()).toEqual(['apart', 'apart', null]);
    expect(roll('a', 40, 'b')).toBe(18);
    alone('a', 29);
    pressLink('b');
    expect(roll('a', 34, 'b')).toBe(21);
    expect(roll('a', 34, 'c')).toBe(5);
  });
  it('nothing is offered where the images do not say where they lie', () => {
    show([
      ['a', BY_HAND, [{ ...today, placeless: true }]],
      ['b', BY_HAND, [{ ...prior, placeless: true }]],
    ]);
    expect([marks(), linksOnScreen()]).toEqual([[null, null], null]);
  });
  it('two by two, soft tissue over lung: each goes along with its own, and a line-up brings the other two', () => {
    const lung = { step: 1.5, count: 120 };
    show([
      ['t1', BY_HAND, [today], 29],
      ['p1', BY_HAND, [prior], 18],
      ['t2', BY_HAND, [{ ...today, ...lung, series: 'T.lung' }], 100],
      ['p2', BY_HAND, [{ ...prior, ...lung, series: 'P.lung' }], 5],
    ]);
    pressLink('t1');
    expect(marks()).toEqual(['here', 'here', 'here', 'here']);
    // today's lung stands at 40 mm: 43 mm in the prior
    expect([pane('t2').index, pane('p2').index]).toEqual([100, 102]);
    expect(roll('t1', 34, 'p1')).toBe(21);
    expect([roll('t1', 34, 't2'), roll('t1', 34, 'p2')]).toEqual([100, 102]);
    // one press, or the key, ends all of the two exams
    pressLink('p2');
    expect(marks()).toEqual(['apart', 'apart', 'apart', 'apart']);
    alone('p2', 60);
    expect(askLink('toggle')).toBe('linked');
    expect(marks()).toEqual(['here', 'here', 'here', 'here']);
    // (34 lined up with 21 again, by the first pair; the prior's lung is where that puts it)
    expect(pane('p2').index).toBe(102);
  });
  it('one by itself with Alt takes the other two along, never the one that is rolled', () => {
    show([
      ['t1', BY_HAND, [today], 29],
      ['p1', BY_HAND, [prior], 18],
      ['t2', BY_HAND, [{ ...today, series: 'T.b' }], 29],
      ['p2', BY_HAND, [{ ...prior, series: 'P.b' }], 18],
    ]);
    pressLink('t1');
    alone('p1', 22);
    goesAlone('p1', pane('p1').index);
    expect([1, 2].flatMap(k => [pane(`t${k}`).index, pane(`p${k}`).index])).toEqual([
      29, 22, 29, 22,
    ]);
  });
  it('exams of one session are not linked (the whole spine); two earlier ones may be', () => {
    show([
      ['a', BY_HAND, [today], 5],
      ['b', BY_HAND, [{ ...today, study: 'S1', series: 'S1.ax' }], 5],
      ['c', BY_HAND, [{ ...today, study: 'S2', series: 'S2.ax' }], 5],
    ]);
    expect([marks(), askLink('toggle')]).toEqual([[null, null, null], null]);
    show([
      ['a', BY_HAND, [prior], 5],
      ['b', BY_HAND, [{ ...prior, study: 'Q', series: 'Q.ax' }], 5],
    ]);
    expect(marks()).toEqual(['apart', 'apart']);
  });
});

it('a page’s own link of images that do not say where they lie is ended, and is about again', () => {
  show([
    ['t', PAGE, [{ ...today, placeless: true }], 29],
    ['p', PAGE, [{ ...prior, placeless: true }], 30],
  ]);
  expect(marks()).toEqual(['about-only', 'about-only']);
  pressLink('t');
  expect(marks()).toEqual(['apart-about', 'apart-about']);
  expect(roll('t', 40, 'p')).toBe(30);
  pressLink('t');
  expect(marks()).toEqual(['about-only', 'about-only']);
  // the prior goes there as it is linked, not with the next roll
  expect(pane('p').index).toBe(43);
  expect(roll('t', 59, 'p')).toBe(63);
});
