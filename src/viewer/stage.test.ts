import { describe, expect, it } from "vitest";
import { arcPath, arcPathFrom, arcPathTo, frameSizeFor } from "./stage";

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
