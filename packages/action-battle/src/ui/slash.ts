/** One shape of the slash: a closed polygon (x, y, x, y…), its color and its opacity. */
export interface SlashShape {
  points: number[];
  color: number;
  alpha: number;
}

export interface SlashOptions {
  /** Where the hero looks: `up`, `down`, `left` or `right`. */
  direction: string;
  /** 0 when the blow starts, 1 when nothing is left of it. */
  progress: number;
  /** The middle of the body, which the blade turns around. */
  x: number;
  y: number;
  /** From the middle of the body to the tip of the blade. */
  radius: number;
  color: number;
  accentColor: number;
}

/**
 * The middle of the body and the reach of its blade, from the hitbox (only the feet) and the picture when it is known. What
 * the picture has below the feet is an empty margin: it has the same above the head. The blade never goes past `reach`, where
 * the blow stops hitting.
 */
export function slashBody(hitbox: { w: number; h: number }, picture?: { top: number; bottom: number } | null, reach = Infinity) {
  const x = hitbox.w / 2;
  // At least the edge of the body: a blow may hit only what touches it
  const within = (radius: number) => Math.min(radius, Math.max(reach, x));
  const margin = Math.max(0, (picture?.bottom ?? 0) - hitbox.h);
  const height = Math.min(picture ? picture.bottom - picture.top - margin * 2 : 0, hitbox.h * 4);
  if (!(height > 0)) return { x, y: hitbox.h / 2, radius: within(Math.max(hitbox.w, hitbox.h) * 1.3) };
  return { x, y: picture!.bottom - margin - height * 0.42, radius: within(Math.max(hitbox.w, height * 0.6)) };
}

const STEPS = 20;
/** The map is seen from above, at an angle: a circle on it is flatter than wide. */
const FLAT = 0.82;
const SWEEP = Math.PI * 0.95;
/** Where the blade starts and which way it turns: from above when seen from the side, from the hand of the sword otherwise. */
const BLOWS: Record<string, { from: number; turn: 1 | -1 }> = {
  down: { from: Math.PI * 0.975, turn: -1 },
  up: { from: -Math.PI * 0.025, turn: -1 },
  left: { from: -Math.PI * 0.525, turn: -1 },
  right: { from: -Math.PI * 0.475, turn: 1 },
};

/**
 * The trail of a blade: a crescent that sweeps in front of the body, pointed at both ends, which its tail catches up while it
 * fades. A soft halo, the blade, then its bright edge.
 */
export function slashShapes({ direction, progress, x, y, radius, color, accentColor }: SlashOptions): SlashShape[] {
  if (!(progress > 0 && progress < 1)) return [];
  const { from, turn } = BLOWS[direction] ?? BLOWS.down;
  // Seen from behind, the blow is beyond the head: never across it
  const middle = direction === "up" ? y - radius * 0.35 : y;
  const head = 1 - (1 - Math.min(1, progress / 0.6)) ** 3;
  const tail = Math.max(0, (progress - 0.3) / 0.7) ** 2 * 0.9;
  const alpha = progress < 0.55 ? 1 : (1 - progress) / 0.45;
  const shape = (outer: number, width: number, tint: number, opacity: number): SlashShape => {
    const near: number[] = [];
    const far: number[] = [];
    for (let step = 0; step <= STEPS; step++) {
      const along = step / STEPS;
      const angle = from + turn * SWEEP * (tail + (head - tail) * along);
      // Thickest behind the tip of the blade
      const inner = outer - width * Math.sin(Math.PI * along ** 1.7);
      far.push(x + Math.cos(angle) * outer, middle + Math.sin(angle) * outer * FLAT);
      near.unshift(x + Math.cos(angle) * inner, middle + Math.sin(angle) * inner * FLAT);
    }
    return { points: [...far, ...near], color: tint, alpha: alpha * opacity };
  };
  return [
    shape(radius * 1.05, radius * 0.6, color, 0.25),
    shape(radius, radius * 0.4, color, 0.8),
    shape(radius * 0.985, radius * 0.16, accentColor, 1),
  ];
}
