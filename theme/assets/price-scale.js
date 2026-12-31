/* Maps a price slider position (0..STEPS) to a price in cents and back.
   Ends are exact: position 0 is the lowest price on the track, STEPS the highest, and
   both mean "no limit". Prices in between snap to round amounts.
   Shopify's filter object exposes the highest price (range_max) but not the lowest, so
   a track that starts at 0 uses a square scale: low prices, where most pieces sit, get
   more room than a linear track would give them. */

export const STEPS = 200;

/** Spread wider than this ratio uses the log scale (when the low end is above 0). */
const LOG_RATIO = 8;

/** Round to a step that suits the amount: 50 cents under $10, up to $50 over $1,000. */
export function nicePrice(cents) {
  const dollars = cents / 100;
  const step = dollars < 10 ? 0.5 : dollars < 50 ? 1 : dollars < 200 ? 5 : dollars < 1000 ? 10 : 50;
  return Math.round(Math.round(dollars / step) * step * 100);
}

export function priceScale(min, max) {
  const lo = Math.max(0, Math.floor(min));
  const hi = Math.max(lo + 1, Math.ceil(max));
  const mode = lo > 0 && hi / lo >= LOG_RATIO ? 'log' : lo === 0 && hi >= 5000 ? 'square' : 'linear';
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  const raw = (t) => {
    if (mode === 'log') return lo * (hi / lo) ** t;
    if (mode === 'square') return hi * t * t;
    return lo + (hi - lo) * t;
  };
  const inverse = (price) => {
    if (mode === 'log') return Math.log(price / lo) / Math.log(hi / lo);
    if (mode === 'square') return Math.sqrt(price / hi);
    return (price - lo) / (hi - lo);
  };

  return {
    min: lo,
    max: hi,
    mode,
    toPrice(position) {
      if (position <= 0) return lo;
      if (position >= STEPS) return hi;
      // Strictly inside the ends (by one 50-cent step), so a rounded value never claims "no limit".
      return clamp(nicePrice(raw(position / STEPS)), lo + 50, hi - 50);
    },
    toPosition(price) {
      if (price === null || price === undefined || Number.isNaN(price)) return null;
      if (price <= lo) return 0;
      if (price >= hi) return STEPS;
      return clamp(Math.round(inverse(price) * STEPS), 1, STEPS - 1);
    },
  };
}

/** Shopify money format ("${{amount}}"); trailing zeros dropped unless trim is false. */
export function formatMoney(cents, format = '${{amount}}', trim = true) {
  const fixed = (cents / 100).toFixed(2);
  const amount = trim ? fixed.replace(/\.00$/, '') : fixed;
  const [whole, fraction] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const value = fraction ? `${grouped}.${fraction}` : grouped;
  return format.replace(/\{\{\s*\w+\s*\}\}/, value);
}
