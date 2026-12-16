// WheelEvent has no portable finger-up event. Lock the axis, emit one step,
// then wait for a pause, a reversal or a second push through the momentum tail.
export function wheelGesture() {
  let last = -Infinity, horizontal, travel = 0, direction = 0;
  let peak = 0, low = 0, previous = 0, turnedAt = -Infinity;
  return ({ deltaX, deltaY, deltaMode, timeStamp }) => {
    if (!deltaX && !deltaY) return 0;
    const gap = timeStamp - last;
    last = timeStamp;
    // A delayed, smaller sample is still momentum, not a fresh gesture.
    const magnitude = Math.max(Math.abs(deltaX), Math.abs(deltaY));
    const restart = gap >= 50 && magnitude >= Math.max(previous, 10);
    if (gap >= 160 || restart || deltaMode) direction = travel = 0;
    if (!direction) {
      const axis = Math.abs(deltaX) > Math.abs(deltaY);
      if (axis !== horizontal) travel = 0;
      horizontal = axis;
    }
    const delta = horizontal ? deltaX : deltaY;
    // Line/page units represent discrete wheel notches, not pixel momentum.
    if (deltaMode) return Math.sign(delta);
    if (!delta) return 0;
    const speed = Math.abs(delta);
    if (direction && direction === Math.sign(delta)) {
      travel = 0;
      // Small bumps in a slowing tail are common. Require a second distinct peak.
      const push = timeStamp - turnedAt >= 90 && low <= peak * 0.6 &&
        previous > low && speed > previous && speed >= Math.max(peak * 0.8, low + 10);
      if (push) {
        direction = 0;
        travel = Math.sign(delta) * previous;
      } else {
        if (speed >= peak) peak = low = speed;
        else low = Math.min(low, speed);
        previous = speed;
        return 0;
      }
    }
    if (travel * delta < 0) travel = 0;
    travel += delta;
    if (Math.abs(travel) < (horizontal ? 18 : 10)) return 0;
    turnedAt = timeStamp;
    peak = low = previous = speed;
    direction = Math.sign(travel);
    travel = 0;
    return direction;
  };
}

export function swipe(dx, dy) {
  return Math.abs(dx) >= 24 && Math.abs(dx) > Math.abs(dy) ? -Math.sign(dx) : 0;
}
