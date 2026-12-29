// The pulse-rate slider with its catch at 40 (PLAN.md section 2).
// The slider moves in "slots": every whole rate from 30 to 100 has one slot, except 40,
// which has CATCH_SLOTS, so the slider stays on 40 a little longer while being dragged.

export const RATE_MIN = 30;
export const RATE_MAX = 100;
export const CATCH_RATE = 40;
export const CATCH_SLOTS = 3;
export const SLOT_MAX = (RATE_MAX - RATE_MIN) + (CATCH_SLOTS - 1); // 72

export function slotToRate(slot) {
  const s = Math.round(Math.min(SLOT_MAX, Math.max(0, Number(slot) || 0)));
  const catchStart = CATCH_RATE - RATE_MIN;           // 10
  if (s < catchStart) return RATE_MIN + s;
  if (s < catchStart + CATCH_SLOTS) return CATCH_RATE;
  return CATCH_RATE + 1 + (s - catchStart - CATCH_SLOTS);
}

// Where the slider stands for a rate (typed rates with a decimal go to the nearest slot).
export function rateToSlot(rate) {
  const r = Math.round(clampRate(rate));
  const catchStart = CATCH_RATE - RATE_MIN;
  if (r < CATCH_RATE) return r - RATE_MIN;
  if (r === CATCH_RATE) return catchStart + Math.floor(CATCH_SLOTS / 2);
  return catchStart + CATCH_SLOTS + (r - CATCH_RATE - 1);
}

// Typed values: 30 to 100, one decimal.
export function clampRate(rate) {
  const x = Number(rate);
  if (!Number.isFinite(x)) return CATCH_RATE;
  return Math.round(Math.min(RATE_MAX, Math.max(RATE_MIN, x)) * 10) / 10;
}
