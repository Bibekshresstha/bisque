import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { blendLoops, hexToRgb, resample, stageLoop } from '../theme/assets/bisque-forms.js';
import { CLAYS, DEFAULT_FORM, clayFor, formFrom, readingProgress, stepProgress } from '../theme/assets/bisque-scenes.js';
import { findVariant } from '../theme/assets/product.js';
import { WHEEL_STAGES } from '../theme/assets/scene-wheel.js';
import { STEPS, formatMoney, nicePrice, priceScale } from '../theme/assets/price-scale.js';

describe('price scale (range-slider price filter)', () => {
  const scale = priceScale(0, 7800);

  it('maps the ends exactly, so an end means "no limit"', () => {
    expect(scale.toPrice(0)).toBe(0);
    expect(scale.toPrice(STEPS)).toBe(7800);
    expect(scale.toPosition(0)).toBe(0);
    expect(scale.toPosition(7800)).toBe(STEPS);
  });

  it('gives low prices more room on a track that starts at 0', () => {
    expect(scale.mode).toBe('square');
    expect(scale.toPrice(STEPS / 2)).toBeLessThan(7800 / 2);
  });

  it('is monotonic and snaps to round amounts inside the ends', () => {
    let last = -1;
    for (let position = 1; position < STEPS; position += 1) {
      const price = scale.toPrice(position);
      expect(price).toBeGreaterThanOrEqual(last);
      expect(price % 50).toBe(0);
      last = price;
    }
  });

  it('uses a log scale when the low end is above 0 and the spread is wide', () => {
    expect(priceScale(500, 20000).mode).toBe('log');
    expect(nicePrice(1234)).toBe(1200);
    expect(nicePrice(23456)).toBe(23000);
    expect(formatMoney(1750)).toBe('$17.50');
    expect(formatMoney(2000)).toBe('$20');
  });
});

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const forms = json('../data/forms.json');
const glazes = json('../data/glazes.json');

describe('variant lookup (glaze and size radios)', () => {
  const variants = [
    { id: 1, options: ['Celadon', 'Small'] },
    { id: 2, options: ['Celadon', 'Large'] },
    { id: 3, options: ['Ash', 'Small'] },
  ];

  it('finds the variant that matches every chosen option', () => {
    expect(findVariant(variants, new Map([[1, 'Celadon'], [2, 'Large']]))?.id).toBe(2);
    expect(findVariant(variants, new Map([[1, 'Ash'], [2, 'Small']]))?.id).toBe(3);
  });

  it('returns null for a combination the pot is not made in', () => {
    expect(findVariant(variants, new Map([[1, 'Ash'], [2, 'Large']]))).toBeNull();
  });
});

describe('scroll position to wheel stage', () => {
  const centres = [100, 400, 700, 1000, 1300];

  it('holds the first and last stage past the ends', () => {
    expect(stepProgress(centres, 0)).toBe(0);
    expect(stepProgress(centres, 2000)).toBe(4);
    expect(stepProgress([], 500)).toBe(0);
  });

  it('holds a stage while its step is near the line, then blends to the next', () => {
    expect(stepProgress(centres, 400)).toBe(1);
    expect(stepProgress(centres, 430)).toBe(1); // inside the hold
    const half = stepProgress(centres, 550);
    expect(half).toBeCloseTo(1.5, 5);
    expect(stepProgress(centres, 670)).toBe(2); // inside the next hold
  });

  it('never goes backwards while scrolling down', () => {
    let last = -1;
    for (let line = 0; line <= 1400; line += 5) {
      const value = stepProgress(centres, line);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
  });

  describe('reading line', () => {
    const box = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, bottom: top + height, height }) });
    const original = (globalThis as Record<string, unknown>).window;
    afterEach(() => {
      (globalThis as Record<string, unknown>).window = original;
    });

    it('reads at the middle of the screen when the plate is beside the steps', () => {
      (globalThis as Record<string, unknown>).window = { innerHeight: 1000 };
      const steps = [box(0, 400), box(300, 400), box(600, 400)]; // centres 200, 500, 800
      // Line at 500 (mid-screen) lands on the second step; the phone line (990) would read the third.
      expect(readingProgress(box(80, 900) as unknown as Element, steps as unknown as Element[])).toBe(1);
    });

    it('reads below the plate on phones, where the plate sticks across the top', () => {
      (globalThis as Record<string, unknown>).window = { innerHeight: 800 };
      const plate = box(0, 370); // line = (370 + 800) / 2 = 585
      const steps = [box(185, 400), box(385, 400)]; // centres 385, 585
      // Line at 585 lands on the second step; mid-screen (400) would still hold the first.
      expect(readingProgress(plate as unknown as Element, steps as unknown as Element[])).toBe(1);
    });
  });
});

describe('scene data stays in step with the data files', () => {
  it('wheel keyframes match data/forms.json', () => {
    expect(WHEEL_STAGES).toEqual(forms.wheel.stages);
  });

  it('the shape stage ends on a pot that exists', () => {
    const last = WHEEL_STAGES[WHEEL_STAGES.length - 1];
    expect(forms.forms[last.form as keyof typeof forms.forms]).toBeTruthy();
  });

  it('clay colours match data/glazes.json', () => {
    for (const [id, clay] of Object.entries(glazes.clays as Record<string, Record<string, unknown>>)) {
      const { name: _name, ...colours } = clay;
      expect(CLAYS[id as keyof typeof CLAYS]).toEqual(colours);
    }
  });

  it('the default form is the wheel vase', () => {
    const { clay, ...shape } = DEFAULT_FORM;
    expect(shape).toEqual(forms.forms['wheel-vase']);
    expect(CLAYS[clay as keyof typeof CLAYS]).toBeTruthy();
  });

  it('falls back to the default form and clay for a section with no product', () => {
    expect(formFrom(null)).toBe(DEFAULT_FORM);
    expect(formFrom({ form: { outer: 'bad' } })).toBe(DEFAULT_FORM);
    expect(clayFor({ clay: 'unknown' })).toBe(CLAYS['buff-stoneware']);
  });
});

describe('lathe profiles', () => {
  it('every wheel stage resamples to the same point count, so stages can blend', () => {
    const loops = WHEEL_STAGES.map((stage) => resample(stageLoop(stage, forms.forms), 120));
    for (const loop of loops) {
      expect(loop).toHaveLength(120);
      for (const [r, y] of loop) {
        expect(Number.isFinite(r) && Number.isFinite(y)).toBe(true);
        expect(r).toBeGreaterThanOrEqual(0);
      }
    }
    const mid = blendLoops(loops[0], loops[1], 0.5);
    expect(mid[60][1]).toBeCloseTo((loops[0][60][1] + loops[1][60][1]) / 2, 5);
  });

  it('reads glaze swatches as linear RGB parts', () => {
    expect(hexToRgb('#8e3b22')).toEqual([0x8e / 255, 0x3b / 255, 0x22 / 255]);
  });
});
