/**
 * Rev 11 milestone 19, PR 2 (F110; docs/rev11/m19-viewer-compare.md §11): how two exams roll together. One made-up body
 * cut by several scans, so the same place is known in each.
 */
import {
  askLink,
  bringBeside,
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
  resetLink,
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
  /** The image it is on its way to. */
  sentTo?: number;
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
  const { viewportId, ids, index, sentTo } = screen.find(p => p.viewportId === id)!;
  return { viewportId, ids, index, sentTo };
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
  Object.assign(screen.find(p => p.viewportId === id)!, { index, sentTo: undefined });
};
const marks = () => screen.map(p => linkMarkOf(p.viewportId));
/** Whatever rolls on by itself, ended. */
const rest = jest.fn();
/** The panes that were sent somewhere, as the viewer is asked to. */
const sent = jest.fn();

beforeEach(() => {
  rest.mockReset();
  setMetadataReader(images.read);
  setLinkHost({
    panes: () => screen,
    pane: id => (screen.some(p => p.viewportId === id) ? pane(id) : null),
    isPrior: study => !['T', 'S1', 'S2'].includes(study),
    isToday: study => study === 'T',
    inOnePlane: (...panes) => {
      const [x, y] = panes.map(it => screen.find(p => p.viewportId === it.viewportId)?.plane);
      return x !== undefined && x === y;
    },
    about,
    send: (id, index) => {
      sent(id);
      alone(id, index);
    },
    rest,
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
    expect(askLink('link')).toBe('lined');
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
  it('neither pane is sent anywhere: the one is on its way already, by the reader’s hand', () => {
    sent.mockClear();
    Object.assign(screen[1], { index: 18, sentTo: 20 });
    goesAlone('p', 20);
    expect(marks()).toEqual(['here', 'here']);
    expect(sent).not.toHaveBeenCalled();
  });
  it('of two that are apart it links nothing', () => {
    pressLink('t');
    alone('p', 18);
    goesAlone('p', pane('p').index);
    expect(marks()).toEqual(['apart', 'apart']);
  });
});

describe('Reset', () => {
  const COR = '@pacsai/compareCT-scroll-cor-0';
  const cor = { plane: 'cor' as const, count: 40, step: 5, top: 100 };
  const [todaysCor, priorsCor] = [
    { ...today, ...cor, series: 'T.cor' },
    { ...prior, ...cor, series: 'P.cor', count: 64 },
  ];
  /** Rolled away by itself with Alt, and let go there. */
  const rolledAway = (id: string, index: number) => {
    alone(id, index);
    goesAlone(id, index);
  };
  const at = (...ids: string[]) => ids.map(id => pane(id).index);
  const onPage = (link: string, x: Cut, y: Cut, i = 29, j = 31) =>
    show([
      ['t', link, [x], i],
      ['p', link, [y], j],
    ]);
  const EVERY = Array.from({ length: 60 }, (_, i) => i);

  it.each(['t', 'p'])('pressed on %s: today stays, and the prior goes as if never lined up', id => {
    const never = EVERY.map(i => roll('t', i, 'p'));
    roll('t', 26, 'p');
    rolledAway('t', 36);
    expect(roll('t', 41, 'p')).not.toBe(never[41]);
    expect(marks()).toEqual(['here', 'here']);
    resetLink(id);
    expect(marks()).toEqual(['about', 'about']);
    expect(at('t', 'p')).toEqual([41, never[41]]);
    expect(EVERY.map(i => roll('t', i, 'p'))).toEqual(never);
  });
  it('past the end of a scan as well; and it can be lined up again', () => {
    rolledAway('p', 18);
    expect(roll('p', 60, 't')).toBe(59);
    expect(marks()).toEqual(['ended', 'here']);
    resetLink('t');
    expect([marks(), at('t', 'p')]).toEqual([
      ['about', 'about'],
      [59, 63],
    ]);
    roll('t', 29, 'p');
    rolledAway('p', 18);
    expect([marks(), roll('t', 34, 'p')]).toEqual([['here', 'here'], 21]);
  });
  it('on every page of that plane; what is lined up in another plane, or with another prior, stays', () => {
    const other = { ...prior, study: 'Q', series: 'Q.ax', space: 'SQ' };
    rolledAway('p', 18);
    onPage(COR, todaysCor, priorsCor);
    rolledAway('p', 12);
    onPage(PAGE, today, other);
    rolledAway('p', 40);
    onPage('lung', { ...today, series: 'T.lung' }, { ...prior, series: 'P.lung' });
    expect(marks()).toEqual(['here', 'here']);
    resetLink('p');
    expect(marks()).toEqual(['about', 'about']);
    onPage(PAGE, today, prior);
    expect(marks()).toEqual(['about', 'about']);
    onPage(COR, todaysCor, priorsCor);
    expect([roll('t', 29, 'p'), marks()]).toEqual([12, ['here', 'here']]);
    onPage(PAGE, today, other);
    expect([roll('t', 29, 'p'), marks()]).toEqual([40, ['here', 'here']]);
  });
  it('of two line-ups that both go by a page between them, both: the press is never for nothing', () => {
    const lying = (nod: number) =>
      onPage(PAGE, { ...today, lying: { nod } }, { ...prior, lying: { nod } });
    for (const nod of [0, 63]) {
      lying(nod);
      rolledAway('p', 18);
    }
    lying(31);
    expect(marks()).toEqual(['here', 'here']);
    resetLink('t');
    expect(marks()).toEqual(['about', 'about']);
  });
  it('axials angled to each disc, lined up at the upper ones and again at the lowest: over the whole scan', () => {
    const discs = (scan: Cut) =>
      [-15, -5, 5, 20, 35].flatMap((tilt, i) =>
        cut({ ...scan, count: 5, step: 4, top: 100 - i * 40, tilt })
      );
    screen = [
      { viewportId: 't', link: PAGE, anyPlane: false, ids: discs(today), index: 2 },
      { viewportId: 'p', link: PAGE, anyPlane: false, ids: discs(prior), index: 2 },
    ];
    rolledAway('p', 4);
    alone('t', 22);
    alone('p', 22);
    // (more than 45 degrees from where the two were lined up)
    expect(marks()).toEqual(['about', 'about']);
    rolledAway('p', 20);
    expect(marks()).toEqual(['here', 'here']);
    resetLink('t');
    for (const i of [22, 17, 12, 7, 2]) {
      expect([roll('t', i, 'p'), marks()]).toEqual([i, ['about', 'about']]);
    }
  });
  it('one that goes by a page from the prior’s side alone, too', () => {
    // two scans cut in one go, lined up; then today's other one beside the prior's angled to each disc
    const flat = (tilt: number, series: string): Cut => ({ ...today, tilt, series });
    onPage(PAGE, flat(0, 'T.ax'), { ...prior, tilt: 35 }, 50);
    rolledAway('p', 40);
    onPage(PAGE, flat(-20, 'T.b'), prior, 40);
    screen[1].ids = [-40, -30, -15, 5, 25].flatMap((tilt, i) =>
      cut({ ...prior, series: 'P.discs', count: 5, step: 4, top: 100 - i * 40, tilt })
    );
    rolledAway('p', 2);
    expect(marks()).toEqual(['here', 'here']);
    // the lowest disc of the prior lies as the first line-up did, and today's scan near enough
    const lowest = () => {
      const level = roll('p', 22, 't');
      Object.assign(screen[0], { index: 40 });
      Object.assign(screen[1], { index: 2 });
      return level;
    };
    const never = Math.round((22 / 24) * 59);
    expect(lowest()).not.toBe(never);
    resetLink('t');
    expect(lowest()).toBe(never);
  });
  it('hung by hand, two by two: every pair of the two exams, each to its own partner; not that of two others', () => {
    const other = { ...prior, study: 'Q', series: 'Q.ax', space: 'SQ', step: 1, count: 200 };
    const lung = { step: 1.5, count: 120 };
    show([
      ['t1', BY_HAND, [today], 29],
      ['p1', BY_HAND, [prior], 18],
      ['t2', BY_HAND, [{ ...today, ...lung, series: 'T.lung' }], 100],
      ['p2', BY_HAND, [{ ...prior, ...lung, series: 'P.lung' }], 5],
      ['t3', BY_HAND, [today], 20],
      ['q', BY_HAND, [other], 90],
    ]);
    pressLink('q');
    pressLink('p1');
    // (between two of today's images)
    roll('q', 100, 't3');
    expect(follow(BY_HAND, pane('t3'), pane('q'), 0)).not.toBe(100);
    sent.mockClear();
    const todays = at('t1', 't2', 't3');
    resetLink('p2');
    expect(marks()).toEqual(['about', 'about', 'about', 'about', 'here', 'here']);
    expect([sent.mock.calls.flat().sort(), at('t1', 't2', 't3')]).toEqual([['p1', 'p2'], todays]);
    expect(at('p1', 'p2', 'q')).toEqual([
      about(pane('t1'), pane('p1')),
      about(pane('t2'), pane('p2')),
      100,
    ]);
  });
  it('by hand, today behind the prior: today stays all the same', () => {
    show([
      ['p', BY_HAND, [prior], 18],
      ['t', BY_HAND, [today], 29],
    ]);
    pressLink('t');
    resetLink('p');
    expect(at('p', 't')).toEqual([about(pane('t'), pane('p')), 29]);
  });
  it('between two windows of today’s it goes once, by the one its mark speaks of', () => {
    show([
      ['t1', PAGE, [today], 29],
      ['p', PAGE, [prior], 18],
      ['t2', PAGE, [today], 29],
    ]);
    goesAlone('p', 18);
    // (the first has just been rolled on; the second goes along once its image is there)
    alone('t1', 44);
    sent.mockClear();
    resetLink('p');
    expect(sent.mock.calls.flat()).toEqual(['p']);
    expect(at('t1', 'p', 't2')).toEqual([44, about(pane('t1'), pane('p')), 29]);
  });
  it('of two earlier exams beside each other, the second goes to the first', () => {
    show([
      ['p', BY_HAND, [prior], 30],
      ['q', BY_HAND, [{ ...prior, study: 'Q', series: 'Q.ax', space: 'SQ', count: 50 }], 10],
    ]);
    pressLink('p');
    expect(marks()).toEqual(['here', 'here']);
    resetLink('q');
    expect([marks(), at('p', 'q')]).toEqual([
      ['about', 'about'],
      [30, about(pane('p'), pane('q'))],
    ]);
  });
  it('a planning picture its series begins with is no plane of it: obliques near that one stay lined up', () => {
    // 40 degrees from the axials today, 50 in the prior: that is less than 45 from its coronal planning picture
    const oblique = (scan: Cut, nod: number) => ({
      ...scan,
      series: `${scan.study}.oblique`,
      lying: { nod },
    });
    const obliques = () => onPage('oblique', oblique(today, 40), oblique(prior, 50));
    obliques();
    rolledAway('p', 12);
    onPage(PAGE, today, prior);
    screen[1].ids = [...cut({ ...prior, count: 1, plane: 'cor' }), ...cut(prior)];
    rolledAway('p', 19);
    resetLink('p');
    expect(marks()).toEqual(['about', 'about']);
    obliques();
    expect([roll('t', 29, 'p'), marks()]).toEqual([12, ['here', 'here']]);
  });
  it('on screen it moves the priors of that plane, and nothing else', () => {
    show([
      ['t1', 'g1', [today], 29],
      ['p1', 'g1', [prior], 30],
      ['t2', 'g2', [{ ...today, series: 'T.lung' }], 10],
      ['p2', 'g2', [{ ...prior, series: 'P.lung' }], 11],
      ['t3', 'g3', [todaysCor], 20],
      ['p3', 'g3', [{ ...priorsCor, step: 1, count: 200 }], 100],
    ]);
    rolledAway('p3', 90);
    // (the reader has left it between two of today's images: from there it is not quite where it stands)
    roll('p3', 102, 't3');
    expect(follow('g3', pane('t3'), pane('p3'), 0)).not.toBe(102);
    rolledAway('p1', 18);
    const before = at('t1', 't2', 't3', 'p3');
    sent.mockClear();
    resetLink('t2');
    expect(sent.mock.calls.flat().sort()).toEqual(['p1', 'p2']);
    expect(marks()).toEqual(['about', 'about', 'about', 'about', 'here', 'here']);
    expect(at('t1', 't2', 't3', 'p3')).toEqual(before);
    expect(at('p1', 'p2')).toEqual(['t1', 't2'].map((t, i) => about(pane(t), pane(`p${i + 1}`))));
  });
  it('the all-in-one: the plane it is in, not the others', () => {
    show([
      ['t', ALL, [today, todaysCor], 29, true],
      ['p', ALL, [prior, priorsCor], 18, true],
    ]);
    rolledAway('p', 18);
    alone('t', 60 + 20);
    rolledAway('p', 64 + 12);
    expect(marks()).toEqual(['here', 'here']);
    resetLink('t');
    expect(marks()).not.toContain('here');
    expect(roll('t', 34, 'p')).toBe(21);
    expect(marks()).toEqual(['here', 'here']);
  });
  it('in a comparison and by hand too, linked at about the same level; the page’s own stays lined up', () => {
    rolledAway('p', 18);
    const page = screen;
    for (const link of [COMPARE_LINK, BY_HAND]) {
      onPage(link, today, prior, 29, 25);
      expect(marks()).toEqual(['apart', 'apart']);
      askLink('link');
      resetLink('t');
      expect([marks(), at('t', 'p')]).toEqual([
        ['about', 'about'],
        [29, 31],
      ]);
      expect(roll('t', 59, 'p')).toBe(63);
    }
    endCompared();
    screen = page;
    expect(marks()).toEqual(['here', 'here']);
  });
  it('a pane still on its way goes by where it is going, and is called back from elsewhere', () => {
    rolledAway('t', 36);
    // today's image 45 and the prior's 50 are asked for; until they come both show others
    Object.assign(screen[0], { index: 40, sentTo: 45 });
    Object.assign(screen[1], { index: 48, sentTo: 50 });
    resetLink('t');
    expect(screen[0]).toMatchObject({ index: 40, sentTo: 45 });
    // (48 is where today's 45 is by about: it shows that already, and must not go on)
    expect(screen[1]).toMatchObject({ index: 48, sentTo: undefined });
  });
  it('ends a flick that rolls on: it would take the two along from where they have just been put', () => {
    rolledAway('p', 18);
    rest.mockImplementation(() => expect(marks()).toEqual(['here', 'here']));
    resetLink('p');
    expect(rest).toHaveBeenCalledTimes(1);
  });
  it('with nothing lined up it does nothing, and tells nobody', () => {
    const told = jest.fn();
    const stop = subscribeLinks(told);
    resetLink('t');
    alone('p', 7);
    resetLink('p');
    expect([told.mock.calls.length, marks(), at('t', 'p')]).toEqual([
      0,
      ['about', 'about'],
      [29, 7],
    ]);
    expect(rest).not.toHaveBeenCalled();
    pressLink('t');
    pressLink('t');
    pressLink('t');
    told.mockClear();
    resetLink('t');
    expect([told.mock.calls.length, marks()]).toEqual([0, ['apart', 'apart']]);
    offerLinks(false);
    resetLink('t');
    expect(marks()).toEqual([null, null]);
    stop();
  });
  it('asked to be linked, the two say how they are; a held place has the line-up again', () => {
    rolledAway('p', 18);
    const held = holdLinks();
    expect(askLink('link')).toBe('lined');
    resetLink('t');
    expect(askLink('link')).toBe('already');
    restoreLinks(held);
    expect([marks(), roll('t', 34, 'p')]).toEqual([['here', 'here'], 21]);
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
  it('its image still on its way, the other goes to that one, not to the one still shown', () => {
    Object.assign(screen[0], { index: 33, sentTo: 35 });
    goesAlone('t1', 35);
    expect(at()).toEqual([33, 18, 35]);
  });
  it('Reset: the prior goes to where both of today’s are', () => {
    alone('t1', 40);
    goesAlone('t1', 40);
    resetLink('t2');
    expect([at(), marks()]).toEqual([
      [40, 43, 40],
      ['about', 'about', 'about'],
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

describe('more than two exams in one link: each goes by today’s, never by another prior', () => {
  const [q, r] = [
    { ...prior, study: 'Q', series: 'Q.ax', space: 'SQ', count: 50, step: 4 },
    { ...prior, study: 'R', series: 'R.ax', space: 'SR', count: 300, step: 2 },
  ];
  const scans: Record<string, Cut> = { t: today, p: prior, q, r };
  const hang = (...order: string[]) => show(order.map(id => [id, PAGE, [scans[id]]]));
  const at = (...ids: string[]) => ids.map(id => pane(id).index);
  const byAbout = (of: string, ...ids: string[]) => ids.map(id => about(pane(of), pane(id)));
  /** One rolled, and every other pane goes along. */
  const rollAll = (id: string, index: number) => {
    alone(id, index);
    for (const it of screen.filter(p => p.viewportId !== id)) {
      const [me, other] = [pane(id), pane(it.viewportId)];
      it.index = follow(PAGE, me, other, about(me, other)) ?? it.index;
    }
  };
  const withAlt = (id: string, by: number) => {
    alone(id, pane(id).index + by);
    goesAlone(id, pane(id).index);
  };
  const markOf = (...ids: string[]) => ids.map(linkMarkOf);

  it.each([
    ['t', 'p', 'r'],
    ['p', 't', 'r'],
    ['r', 'p', 't'],
  ])(
    '%s, %s, %s: a prior rolled takes today along, and the other prior goes to where today is',
    (...order) => {
      hang(...order);
      rollAll('t', 20);
      withAlt('p', 6);
      expect(markOf('p', 'r')).toEqual(['here', 'about']);
      rollAll('p', pane('p').index + 14);
      // (not by the two priors' own place: that is another)
      expect(at('r')).toEqual(byAbout('t', 'r'));
      expect(at('r')).not.toEqual(byAbout('p', 'r'));
      // both lined up: rolled by any of the three, each is where its mark says
      withAlt('r', -40);
      const [offP, offR] = [
        height(prior, pane('p').index) - height(today, pane('t').index),
        height(r, pane('r').index) - height(today, pane('t').index),
      ];
      for (const [id, to] of [
        ['r', 120],
        ['p', 22],
        ['t', 25],
      ] as const) {
        rollAll(id, to);
        expect(markOf('p', 'r')).toEqual(['here', 'here']);
        const level = height(today, pane('t').index);
        expect(Math.abs(height(prior, pane('p').index) - level - offP)).toBeLessThanOrEqual(4);
        expect(Math.abs(height(r, pane('r').index) - level - offR)).toBeLessThanOrEqual(4);
      }
    }
  );
  it('Reset on a prior is of that one alone: the other is not moved, lined up or not', () => {
    hang('t', 'p', 'r');
    rollAll('t', 25);
    withAlt('p', 6);
    // (between two of today's)
    rollAll('r', 164);
    const [t, , there] = at('t', 'p', 'r');
    sent.mockClear();
    resetLink('p');
    expect([markOf('t', 'p', 'r'), sent.mock.calls.flat()]).toEqual([
      ['about', 'about', 'about'],
      ['p'],
    ]);
    expect(at('t', 'p', 'r')).toEqual([t, ...byAbout('t', 'p'), there]);
    expect(askLink('link')).toBe('already');
    withAlt('p', 6);
    withAlt('r', 30);
    resetLink('p');
    expect(markOf('p', 'r')).toEqual(['about', 'here']);
    expect(askLink('link')).toBe('lined');
    resetLink('r');
    expect(at('p', 'r')).toEqual(byAbout('t', 'p', 'r'));
  });
  it('today by itself with Alt is lined up with both; Reset on today is of both', () => {
    hang('p', 't', 'r');
    rollAll('t', 30);
    withAlt('t', 10);
    expect(markOf('t', 'p', 'r')).toEqual(['here', 'here', 'here']);
    resetLink('t');
    expect(markOf('t', 'p', 'r')).toEqual(['about', 'about', 'about']);
    expect(at('t', 'p', 'r')).toEqual([40, ...byAbout('t', 'p', 'r')]);
  });
  it('one that is apart goes with nobody, and nobody with it; its line-up is kept', () => {
    hang('t', 'p', 'r');
    rollAll('t', 30);
    withAlt('p', 8);
    pressLink('p');
    expect(markOf('p', 'r')).toEqual(['apart', 'about']);
    const [was] = at('p');
    rollAll('r', 200);
    expect(at('p')).toEqual([was]);
    const others = at('t', 'r');
    rollAll('p', 3);
    expect(at('t', 'r')).toEqual(others);
    withAlt('r', 20);
    resetLink('r');
    expect(markOf('p', 'r')).toEqual(['apart', 'about']);
    // (a comparison of the two would open there)
    const kept = () => linedLevel(pane('t').ids, 30, pane('p').ids)?.index;
    expect(kept()).toBe(was);
    // nor is it given up where today is reset
    hang('t', 'r', 'p');
    withAlt('t', 5);
    resetLink('t');
    expect([markOf('t', 'r', 'p'), kept()]).toEqual([['about', 'about', 'apart'], was]);
  });
  it('lined up both, they go on together past the end of today’s scan, to the millimetre, and back', () => {
    const short: Cut = { ...today, count: 20 };
    show([
      ['t', PAGE, [short], 10],
      ['p', PAGE, [prior], 12],
      ['r', PAGE, [r], 40],
    ]);
    goesAlone('p', 12);
    goesAlone('r', 40);
    const apart = height(prior, 12) - height(r, 40);
    const off = () => Math.abs(height(prior, at('p')[0]) - height(r, at('r')[0]) - apart);
    for (const [id, to] of [
      ['p', 40],
      ['r', 160],
      ['r', 25],
      ['p', 55],
    ] as const) {
      rollAll(id, to);
      expect(off()).toBeLessThanOrEqual(2.5);
    }
    // (today's has ended there, and says so)
    expect([at('t'), markOf('t')]).toEqual([[19], ['ended']]);
    // from no image of today's in a gap of its scan, either
    screen[0].ids = cut(short).filter((_, i) => i < 5 || i > 14);
    for (const to of [10, 12, 14]) {
      rollAll('p', to);
      expect(off()).toBeLessThanOrEqual(1);
    }
  });
  it('by about both, they go as far through each other’s scan, though today’s has four pictures', () => {
    show([
      ['t', PAGE, [{ ...today, step: 45, count: 4 }]],
      ['p', PAGE, [prior]],
      ['r', PAGE, [r]],
    ]);
    for (const index of [5, 17, 31, 62]) {
      rollAll('p', index);
      expect(at('r')).toEqual(byAbout('p', 'r'));
    }
    expect(at('t')).toEqual([3]);
  });
  it('one exam leads: another of today’s session goes by today’s, and a prior is at today’s level after Reset', () => {
    const session = { ...today, study: 'S1', series: 'S1.ax', space: 'SS', count: 80 };
    show([
      ['t', PAGE, [today], 29],
      ['s', PAGE, [session], 60],
      ['p', PAGE, [prior], 31],
    ]);
    withAlt('p', -6);
    expect(markOf('t', 's', 'p')).toEqual(['about', 'about', 'here']);
    sent.mockClear();
    resetLink('p');
    expect(at('t', 's', 'p')).toEqual([29, 60, ...byAbout('t', 'p')]);
    pressLink('p');
    rollAll('p', 3);
    expect(at('t', 's')).toEqual([29, 60]);
  });
  it('today’s own exam leads, though another of its session stands before it', () => {
    show([
      ['s', PAGE, [{ ...today, study: 'S1', series: 'S1.ax', space: 'SS', count: 80 }], 60],
      ['t', PAGE, [today], 29],
      ['p', PAGE, [prior], 25],
    ]);
    goesAlone('p', 25);
    // (so it is lined up with today on a page of the two as well)
    show([
      ['t', PAGE, [today], 29],
      ['p', PAGE, [prior], 25],
    ]);
    expect(marks()).toEqual(['here', 'here']);
  });
  it('axials angled to each disc, both priors lined up at the upper ones and at the lowest: each by the line-up there', () => {
    const discs = (scan: Cut) =>
      [-15, -5, 5, 20, 35].flatMap((tilt, i) =>
        cut({ ...scan, count: 5, step: 4, top: 100 - i * 40, tilt })
      );
    screen = [today, prior, q].map((scan, i) => ({
      viewportId: ['t', 'p', 'q'][i],
      link: PAGE,
      anyPlane: false,
      plane: 'ax',
      ids: discs(scan),
      index: 2,
    }));
    const lineUp = (at: number, p: number, o: number) => {
      for (const [id, index] of [
        ['t', at],
        ['p', p],
        ['q', o],
      ] as const) {
        alone(id, index);
      }
      goesAlone('p', p);
      goesAlone('q', o);
    };
    // at the upper discs the two priors are one image apart, at the lowest three the other way
    lineUp(2, 2, 3);
    lineUp(22, 23, 20);
    for (const index of [0, 1, 2, 3]) {
      rollAll('p', index);
      expect([index, ...at('q')]).toEqual([index, index + 1]);
    }
  });
  it('one that goes by another prior, for today lies across it, goes to where that one is sent', () => {
    show([
      ['t', PAGE, [today], 40],
      ['p', PAGE, [{ ...prior, lying: { nod: 40 } }], 20],
      ['q', PAGE, [{ ...q, lying: { nod: 80 }, plane: 'ax' }], 10],
    ]);
    Object.assign(screen[2], { plane: 'cor' });
    goesAlone('p', 20);
    goesAlone('q', 10);
    expect(markOf('t', 'p', 'q')).toEqual(['here', 'here', 'here']);
    resetLink('p');
    expect(at('t')).toEqual([40]);
    expect(at('p')).toEqual(byAbout('t', 'p'));
    expect(at('q')).toEqual(byAbout('p', 'q'));
  });
  it('one prior in two windows shows the same image in both', () => {
    show([
      ['t', PAGE, [{ ...today, step: 9, count: 20 }]],
      ['r', PAGE, [r]],
      ['r2', PAGE, [r]],
    ]);
    for (const index of [7, 101, 222]) {
      rollAll('r', index);
      expect(at('r2')).toEqual([index]);
    }
    withAlt('r', 9);
    expect(at('r2')).toEqual([231]);
    // let go of today as well
    pressLink('r');
    const [was] = at('t');
    rollAll('r', 50);
    expect(at('t', 'r2')).toEqual([was, 50]);
  });
  it('by hand they go two by two all the same: two priors beside each other, and today beside a third', () => {
    show([
      ['p', BY_HAND, [prior], 18],
      ['q', BY_HAND, [q], 9],
      ['t', BY_HAND, [today], 30],
      ['r', BY_HAND, [r], 50],
    ]);
    pressLink('p');
    expect(markOf('p', 'q', 't', 'r')).toEqual(['here', 'here', 'apart', 'apart']);
    roll('p', 26, 'q');
    expect(
      Math.abs(height(prior, 18) - height(prior, 26) - (height(q, 9) - height(q, at('q')[0])))
    ).toBeLessThanOrEqual(2);
    expect(at('t', 'r')).toEqual([30, 50]);
    resetLink('q');
    expect(markOf('p', 'q', 't', 'r')).toEqual(['about', 'about', 'apart', 'apart']);
    expect(at('p', 'q', 't', 'r')).toEqual([26, ...byAbout('p', 'q'), 30, 50]);
  });
  it('earlier exams alone go by the first on the page', () => {
    hang('p', 'q', 'r');
    rollAll('p', 20);
    const never = at('p', 'q', 'r');
    withAlt('q', 8);
    expect(markOf('p', 'q', 'r')).toEqual(['here', 'here', 'about']);
    rollAll('q', pane('q').index + 5);
    expect(at('r')).toEqual(byAbout('p', 'r'));
    rollAll('p', 20);
    resetLink('q');
    expect([markOf('p', 'q', 'r'), at('p', 'q', 'r')]).toEqual([
      ['about', 'about', 'about'],
      never,
    ]);
    // (and the first in two windows stays in both)
    show([
      ['p', PAGE, [prior], 20],
      ['q', PAGE, [q], 30],
      ['p2', PAGE, [prior], 20],
    ]);
    goesAlone('q', 30);
    resetLink('p2');
    expect(at('p', 'q', 'p2')).toEqual([20, ...byAbout('p', 'q'), 20]);
  });
  it('where today lies across them, two priors go by each other, and say so', () => {
    hang('t', 'p', 'q');
    Object.assign(screen[0], { ids: cut({ ...today, plane: 'cor' }), plane: 'cor' });
    expect(markOf('t', 'p', 'q')).toEqual([null, 'about', 'about']);
    rollAll('p', 40);
    expect(at('t', 'q')).toEqual([0, ...byAbout('p', 'q')]);
    withAlt('q', 5);
    expect(markOf('p', 'q')).toEqual(['here', 'here']);
    resetLink('p');
    expect(at('p', 'q')).toEqual([40, ...byAbout('p', 'q')]);
  });
  it('one made large and small again: the others are where it has led today', () => {
    hang('t', 'p', 'r');
    rollAll('t', 30);
    withAlt('p', 8);
    alone('p', 50);
    bringBeside(PAGE, 'p', 'r', false, true);
    bringBeside(PAGE, 'p', 't', false, true);
    expect(at('r')).toEqual(byAbout('t', 'r'));
    expect(at('t')).not.toEqual([30]);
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
  it('two priors in four panes, as in a mirror: the later of a pair goes to the one before it', () => {
    const other = { ...prior, study: 'Q', series: 'Q.ax', space: 'SQ' };
    const lung = { step: 2.5, count: 128 };
    show([
      ['p1', BY_HAND, [prior], 20],
      ['q1', BY_HAND, [other], 24],
      ['q2', BY_HAND, [{ ...other, ...lung, series: 'Q.lung' }], 90],
      ['p2', BY_HAND, [{ ...prior, ...lung, series: 'P.lung' }], 5],
    ]);
    sent.mockClear();
    pressLink('p1');
    expect(sent.mock.calls.flat()).toEqual(['p2']);
    expect(marks()).toEqual(['here', 'here', 'here', 'here']);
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
