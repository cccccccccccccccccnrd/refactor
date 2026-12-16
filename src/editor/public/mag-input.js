// Wheel events have no portable finger-up signal. Keep the first turn easy,
// but make each repeat earn its own distance after the initial impulse.
export function wheelGesture() {
  let last = -Infinity, turnedAt = -Infinity, windowStart = -Infinity;
  let horizontal, direction = 0, travel = 0, previous = 0, peak = 0, low = 0;
  return ({ deltaX, deltaY, deltaMode, timeStamp }) => {
    if (!deltaX && !deltaY) return 0;
    const gap = timeStamp - last;
    last = timeStamp;
    const axis = Math.abs(deltaX) > Math.abs(deltaY);
    const input = axis ? deltaX : deltaY;
    if (deltaMode) return Math.sign(input); // discrete line/page notches
    if (gap >= 160 || (gap >= 50 && Math.abs(input) >= Math.max(previous, 20))) {
      direction = travel = 0;
    }
    if (!direction) {
      if (axis !== horizontal) travel = 0;
      horizontal = axis;
    }
    const delta = horizontal ? deltaX : deltaY;
    if (!delta) return 0;
    if (direction * delta < 0 || travel * delta < 0) direction = travel = 0;
    const speed = Math.abs(delta);
    if (direction) {
      const elapsed = timeStamp - turnedAt;
      // A second deliberate push can overtake the first swipe's momentum.
      const push = elapsed >= 90 && previous > low && speed > previous && speed >= Math.max(peak, 2 * low);
      if (speed > peak) peak = low = speed;
      else low = Math.min(low, speed);
      previous = speed;
      if (!push) {
        if (elapsed < (horizontal ? 135 : 65)) return 0;
        // Never accumulate a long stream of tiny momentum events into another page.
        if (timeStamp - windowStart > 100) {
          windowStart = timeStamp;
          travel = 0;
        }
        travel += delta;
        if (elapsed < 100 || Math.abs(travel) < (horizontal ? 150 : 80)) return 0;
      }
    } else {
      travel += delta;
      if (Math.abs(travel) < (horizontal ? 20 : 8)) return 0;
    }
    turnedAt = timeStamp;
    windowStart = -Infinity;
    previous = peak = low = speed;
    direction = Math.sign(delta);
    travel = 0;
    return direction;
  };
}

export function swipe(dx, dy) {
  return Math.abs(dx) >= 18 && Math.abs(dx) > Math.abs(dy) ? -Math.sign(dx) : 0;
}
