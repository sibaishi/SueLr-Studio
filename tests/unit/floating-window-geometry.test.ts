import { describe, expect, it } from 'vitest';
import { constrainFloatingWindowBounds, resizeFloatingWindowBounds } from '@/ui/useFloatingWindow';

const viewport = { width: 1200, height: 800 };
const base = { x: 100, y: 100, width: 400, height: 300 };

describe('floating window geometry', () => {
  it('clamps size and position into the viewport with a 12px margin', () => {
    expect(constrainFloatingWindowBounds({ x: -100, y: -50, width: 100, height: 80 }, viewport)).toEqual({
      x: 12,
      y: 12,
      width: 320,
      height: 280,
    });
    expect(constrainFloatingWindowBounds({ x: 900, y: 600, width: 400, height: 300 }, viewport)).toEqual({
      x: 788,
      y: 488,
      width: 400,
      height: 300,
    });
  });

  it('lets the available viewport win when it is smaller than the minimums', () => {
    expect(constrainFloatingWindowBounds({ x: 0, y: 0, width: 500, height: 500 }, { width: 300, height: 200 })).toEqual(
      { x: 12, y: 12, width: 276, height: 176 },
    );
  });

  it('resizes from an edge while keeping the opposite edge fixed', () => {
    expect(resizeFloatingWindowBounds(base, 50, 20, 'e', viewport)).toMatchObject({ x: 100, width: 450, height: 300 });
    expect(resizeFloatingWindowBounds(base, -50, 20, 'w', viewport)).toMatchObject({ x: 50, width: 450, height: 300 });
    expect(resizeFloatingWindowBounds(base, 20, -50, 'n', viewport)).toMatchObject({ y: 50, width: 400, height: 350 });
    expect(resizeFloatingWindowBounds(base, 20, 50, 's', viewport)).toMatchObject({ y: 100, width: 400, height: 350 });
  });

  it('resizes both axes for corners', () => {
    expect(resizeFloatingWindowBounds(base, 50, 20, 'se', viewport)).toMatchObject({
      x: 100,
      y: 100,
      width: 450,
      height: 320,
    });
    expect(resizeFloatingWindowBounds(base, -50, -20, 'nw', viewport)).toMatchObject({
      x: 50,
      y: 80,
      width: 450,
      height: 320,
    });
  });

  it('clamps shrinking and growing to the minimums and viewport edges', () => {
    expect(resizeFloatingWindowBounds(base, 500, 0, 'w', viewport)).toMatchObject({ x: 180, width: 320 });
    expect(resizeFloatingWindowBounds(base, 0, 500, 'n', viewport)).toMatchObject({ y: 120, height: 280 });
    expect(resizeFloatingWindowBounds(base, 1000, 0, 'e', viewport)).toMatchObject({ width: 1088, x: 100 });
    expect(resizeFloatingWindowBounds(base, -500, 0, 'w', viewport)).toMatchObject({ x: 12, width: 488 });
  });
});
