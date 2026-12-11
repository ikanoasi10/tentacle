import { describe, expect, it } from "vitest";
import {
  arcPath,
  arcPathFrom,
  arcPathTo,
  clampCardCenter,
  frameSizeFor,
  localCenter,
  relaxNodes,
  separateFromNodes,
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

describe("separateFromNodes", () => {
  it("leaves a point that is far enough alone", () => {
    expect(separateFromNodes({ x: 200, y: 100 }, [{ x: 100, y: 100 }], 52)).toEqual({
      x: 200,
      y: 100,
    });
  });

  it("pushes a close point out to the minimum distance", () => {
    const p = separateFromNodes({ x: 120, y: 100 }, [{ x: 100, y: 100 }], 52);
    expect(Math.hypot(p.x - 100, p.y - 100)).toBeCloseTo(52);
    expect(p.y).toBe(100);
  });

  it("pushes an exactly overlapping point sideways", () => {
    expect(separateFromNodes({ x: 100, y: 100 }, [{ x: 100, y: 100 }], 52)).toEqual({
      x: 152,
      y: 100,
    });
  });

  it("satisfies several neighbours at once when possible", () => {
    const others = [
      { x: 100, y: 100 },
      { x: 100, y: 220 },
    ];
    const p = separateFromNodes({ x: 110, y: 160 }, others, 52);
    for (const o of others) expect(Math.hypot(p.x - o.x, p.y - o.y)).toBeGreaterThanOrEqual(51.9);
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
