
export const clamp = (min: number, value: number, max: number) =>
  value < min ? min : value > max ? max : value;

export const easeInOutBack = (progress: number): number => {
  const overshoot = 1.70158 * 1.525;
  return progress < 0.5
    ? ((2 * progress) ** 2 * ((overshoot + 1) * 2 * progress - overshoot)) / 2
    : ((2 * progress - 2) ** 2 * ((overshoot + 1) * (progress * 2 - 2) + overshoot) + 2) / 2;
};

export const easeOutExpo = (progress: number): number =>
  progress === 1 ? 1 : 1 - 2 ** (-10 * progress);

export const setMin = (set: Set<number>): number => {
  let minValue = Infinity;
  for (const value of set) {
    if (value < minValue) minValue = value;
  }
  return minValue === Infinity ? -1 : minValue;
};
