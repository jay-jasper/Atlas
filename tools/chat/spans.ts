const DAY = 86_400_000;
/** 0 是今天，1 是最近七天，2 是更早。 */
export const spanOf = (at: number, now = Date.now()) => {
  const today = new Date(now).setHours(0, 0, 0, 0);
  return at >= today ? 0 : at >= today - 6 * DAY ? 1 : 2;
};
