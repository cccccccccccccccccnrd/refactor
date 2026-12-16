// Both wheels shrink the gap and the items together away from the selection.
export const wheelScale = distance => Math.max(0.55, 1 - 0.12 * Math.abs(distance));

export function wheelStep(distance, inner, outer) {
  return inner * wheelScale(distance - 1) / 2 + (outer / 2 + 18) * wheelScale(distance);
}
