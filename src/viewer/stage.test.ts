import { describe, expect, it } from "vitest";
import { arcPath, arcPathTo } from "./stage";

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

  it("ends on the curve at t=0.5", () => {
    const full = parse(arcPath(10, 20, 300, 200));
    const half = parse(arcPathTo(10, 20, 300, 200, 0.5));
    expect(half.qx).toBeCloseTo((10 + full.qx) / 2);
    expect(half.qy).toBeCloseTo((20 + full.qy) / 2);
    expect(half.x2).toBeCloseTo(0.25 * 10 + 0.5 * full.qx + 0.25 * 300);
    expect(half.y2).toBeCloseTo(0.25 * 20 + 0.5 * full.qy + 0.25 * 200);
  });
});
