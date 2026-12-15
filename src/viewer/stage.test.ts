import { describe, expect, it } from "vitest";
import {
  arcPath,
  arcPathFrom,
  arcPathTo,
  clampCardCenter,
  defaultPos,
  frameSizeFor,
  localCenter,
  pixelShiftOffset,
  relaxNodes,
  showAttempt,
} from "./stage";

function parse(d: string) {
  const m = d.match(/^M ([\d.-]+) ([\d.-]+) Q ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+)$/);
  if (!m) throw new Error("unexpected path: " + d);
  return { x1: +m[1], y1: +m[2], qx: +m[3], qy: +m[4], x2: +m[5], y2: +m[6] };
}

describe("arcPathTo", () => {
  it("equals the full arc at t=1", () => {
    expect(arcPathTo(10, 20, 300, 200, 1)).toBe(arcPath(10, 20, 300, 200));
  });

  it("collapses to the start point at t=0", () => {
    const p = parse(arcPathTo(10, 20, 300, 200, 0));
    expect(p.qx).toBe(10);
    expect(p.qy).toBe(20);
    expect(p.x2).toBe(10);
    expect(p.y2).toBe(20);
  });

  it("arcPathFrom equals the full arc at t=0", () => {
    expect(arcPathFrom(10, 20, 300, 200, 0)).toBe(arcPath(10, 20, 300, 200));
  });

  it("arcPathFrom collapses to the end point at t=1", () => {
    const p = parse(arcPathFrom(10, 20, 300, 200, 1));
    expect(p.x1).toBe(300);
    expect(p.y1).toBe(200);
    expect(p.qx).toBe(300);
    expect(p.qy).toBe(200);
  });

  it("arcPathFrom starts on the curve at t=0.5", () => {
    const full = parse(arcPath(10, 20, 300, 200));
    const half = parse(arcPathFrom(10, 20, 300, 200, 0.5));
    expect(half.x1).toBeCloseTo(0.25 * 10 + 0.5 * full.qx + 0.25 * 300);
    expect(half.y1).toBeCloseTo(0.25 * 20 + 0.5 * full.qy + 0.25 * 200);
    expect(half.qx).toBeCloseTo((full.qx + 300) / 2);
    expect(half.qy).toBeCloseTo((full.qy + 200) / 2);
    expect(half.x2).toBe(300);
    expect(half.y2).toBe(200);
  });

  it("ends on the curve at t=0.5", () => {
    const full = parse(arcPath(10, 20, 300, 200));
    const half = parse(arcPathTo(10, 20, 300, 200, 0.5));
    expect(half.qx).toBeCloseTo((10 + full.qx) / 2);
    expect(half.qy).toBeCloseTo((20 + full.qy) / 2);
    expect(half.x2).toBeCloseTo(0.25 * 10 + 0.5 * full.qx + 0.25 * 300);
    expect(half.y2).toBeCloseTo(0.25 * 20 + 0.5 * full.qy + 0.25 * 200);
  });
});

describe("frameSizeFor", () => {
  it("fits a landscape image within the frame bounds", () => {
    expect(frameSizeFor(400, 300)).toEqual({ width: 153, height: 115 });
  });

  it("fits a portrait image by height", () => {
    expect(frameSizeFor(300, 500)).toEqual({ width: 69, height: 115 });
  });

  it("keeps an exact-fit image as is", () => {
    expect(frameSizeFor(190, 115)).toEqual({ width: 190, height: 115 });
  });

  it("never shrinks a side below a pixel", () => {
    expect(frameSizeFor(10000, 10)).toEqual({ width: 190, height: 1 });
  });
});

describe("localCenter", () => {
  it("returns the element centre relative to the stage origin", () => {
    expect(
      localCenter({ left: 130, top: 60, width: 200, height: 100 }, { left: 30, top: 10 }),
    ).toEqual({
      x: 200,
      y: 100,
    });
  });
});

describe("clampCardCenter", () => {
  it("keeps a centre that already fits", () => {
    expect(clampCardCenter(400, 300, 800, 600, 100, 50)).toEqual({ cx: 400, cy: 300 });
  });

  it("pulls a centre back inside the margins", () => {
    const { cx, cy } = clampCardCenter(5, 1000, 800, 600, 100, 50);
    expect(cx).toBe(100 + 8);
    expect(cy).toBe(600 - 50 - 8);
  });
});

describe("relaxNodes", () => {
  it("separates exactly overlapping nodes", () => {
    const [a, b] = relaxNodes(
      [
        { x: 100, y: 100 },
        { x: 100, y: 100 },
      ],
      52,
    );
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(51.9);
  });

  it("leaves distant nodes alone", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ];
    expect(relaxNodes(pts, 52)).toEqual(pts);
  });

  it("spreads a cluster of three", () => {
    const pts = relaxNodes(
      [
        { x: 100, y: 100 },
        { x: 105, y: 100 },
        { x: 102, y: 105 },
      ],
      52,
    );
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThanOrEqual(50);
  });
});

describe("relaxNodes exact geometry", () => {
  it("splits two close nodes symmetrically along their axis", () => {
    expect(
      relaxNodes(
        [
          { x: 100, y: 100 },
          { x: 120, y: 100 },
        ],
        52,
      ),
    ).toEqual([
      { x: 84, y: 100 },
      { x: 136, y: 100 },
    ]);
  });

  it("splits overlapping nodes left and right by index", () => {
    expect(
      relaxNodes(
        [
          { x: 100, y: 100 },
          { x: 100, y: 100 },
        ],
        52,
      ),
    ).toEqual([
      { x: 74, y: 100 },
      { x: 126, y: 100 },
    ]);
  });

  it("pushes diagonally along the connecting line", () => {
    const [a, b] = relaxNodes(
      [
        { x: 100, y: 100 },
        { x: 106, y: 108 },
      ],
      52,
    );
    expect(a.x).toBeCloseTo(87.4);
    expect(a.y).toBeCloseTo(83.2);
    expect(b.x).toBeCloseTo(118.6);
    expect(b.y).toBeCloseTo(124.8);
  });

  it("leaves nodes exactly at the minimum distance alone", () => {
    const pts = [
      { x: 100, y: 100 },
      { x: 152, y: 100 },
    ];
    expect(relaxNodes(pts, 52)).toEqual(pts);
  });
});

describe("pixelShiftOffset", () => {
  it("walks a small circle and repeats every eight steps", () => {
    const offsets = Array.from({ length: 8 }, (_, i) => pixelShiftOffset(i));
    expect(offsets[0]).toEqual({ x: 3, y: 0 });
    expect(offsets[2]).toEqual({ x: 0, y: 3 });
    expect(offsets[4]).toEqual({ x: -3, y: 0 });
    expect(offsets[6]).toEqual({ x: 0, y: -3 });
    expect(pixelShiftOffset(8)).toEqual(offsets[0]);
    for (const o of offsets) expect(Math.hypot(o.x, o.y)).toBeLessThanOrEqual(3.2);
  });
});

describe("stage exact values", () => {
  it("arcPath control point is exact", () => {
    expect(arcPath(0, 0, 100, 0)).toBe("M 0 0 Q 50 -22, 100 0");
    const capped = parse(arcPath(0, 0, 1000, 0));
    expect(capped.qy).toBe(-130);
    const asym = parse(arcPath(10, 20, 300, 200));
    expect(asym.qx).toBe(155);
    expect(asym.qy).toBeCloseTo(34.94, 1);
  });
  it("out-of-range t clamps to the full arc", () => {
    expect(arcPathFrom(10, 20, 300, 200, -0.5)).toBe(arcPath(10, 20, 300, 200));
    expect(arcPathTo(10, 20, 300, 200, 1.5)).toBe(arcPath(10, 20, 300, 200));
  });
  it("defaultPos places nodes on the ring", () => {
    expect(defaultPos(0, 4).x).toBeCloseTo(0.5);
    expect(defaultPos(0, 4).y).toBeCloseTo(0.18);
    expect(defaultPos(1, 4).x).toBeCloseTo(0.88);
    expect(defaultPos(1, 4).y).toBeCloseTo(0.52);
    expect(defaultPos(2, 4).y).toBeCloseTo(0.86);
    expect(defaultPos(0, 0)).toEqual(defaultPos(0, 1));
  });
  it("relaxNodes returns the same array when not crowded", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 52, y: 0 },
    ];
    expect(relaxNodes(pts, 52)).toBe(pts);
  });
  it("clampCardCenter clamps the opposite corner", () => {
    expect(clampCardCenter(1000, 5, 800, 600, 100, 50)).toEqual({ cx: 692, cy: 58 });
  });
});

describe("relaxNodes exact distance", () => {
  it("does not push a point exactly minDist away while relaxing others", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 52, y: 0 },
      { x: 52, y: 10 },
    ];
    const result = relaxNodes(pts, 52);
    expect(result[0]).toBe(pts[0]);
  });
});

describe("showAttempt", () => {
  it.each([
    { width: 960, height: 540, retry: 0, expected: "show" },
    { width: 1, height: 1, retry: 8, expected: "show" },
    { width: 0, height: 540, retry: 0, expected: "retry" },
    { width: 960, height: 0, retry: 7, expected: "retry" },
    { width: 0, height: 0, retry: 7, expected: "retry" },
    { width: 0, height: 540, retry: 8, expected: "give-up" },
    { width: 960, height: 0, retry: 9, expected: "give-up" },
  ])(
    "decides $expected for $width x $height at retry $retry",
    ({ width, height, retry, expected }) => {
      expect(showAttempt(width, height, retry)).toBe(expected);
    },
  );
});
