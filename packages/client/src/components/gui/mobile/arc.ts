export interface ArcItem {
  name: string;
  width: number;
  height: number;
}

export interface ArcLayout {
  width: number;
  height: number;
  /** Top left corner of each button, the main one being `action`. */
  places: Record<string, { left: number; top: number }>;
}

/** From the side of the main button to a little past its top. */
const FROM = Math.PI * 1.04;
const TO = Math.PI * 0.46;

/**
 * Places buttons in an arc around the main one, which sits in the corner of the
 * screen: they all stay under the thumb, and take half the width of a row.
 *
 * @param main - Size of the action button.
 * @param items - The other buttons, from the bottom of the arc to its top.
 * @param options - `gap` between the buttons; `mirrored` for the left corner.
 */
export function arcLayout(
  main: { width: number; height: number },
  items: ArcItem[],
  { gap = 14, mirrored = false }: { gap?: number; mirrored?: boolean } = {},
): ArcLayout {
  const largest = Math.max(0, ...items.map(({ width, height }) => Math.max(width, height)));
  const step = items.length > 1 ? (FROM - TO) / (items.length - 1) : 0;
  // Far enough from the main button, and from each other
  const radius = items.length
    ? Math.max((Math.max(main.width, main.height) + largest) / 2 + gap, step ? (largest + gap / 2) / (2 * Math.sin(step / 2)) : 0)
    : 0;
  const centers = [
    { name: "action", ...main, x: 0, y: 0 },
    ...items.map((item, index) => {
      const angle = items.length > 1 ? FROM - step * index : Math.PI * 0.75;
      return { ...item, x: Math.cos(angle) * radius * (mirrored ? -1 : 1), y: -Math.sin(angle) * radius };
    }),
  ];
  const left = Math.min(...centers.map(({ x, width }) => x - width / 2));
  const right = Math.max(...centers.map(({ x, width }) => x + width / 2));
  const top = Math.min(...centers.map(({ y, height }) => y - height / 2));
  const bottom = Math.max(...centers.map(({ y, height }) => y + height / 2));
  return {
    width: Math.ceil(right - left),
    height: Math.ceil(bottom - top),
    places: Object.fromEntries(centers.map(({ name, x, y, width, height }) => [
      name,
      { left: Math.round(x - width / 2 - left), top: Math.round(y - height / 2 - top) },
    ])),
  };
}
