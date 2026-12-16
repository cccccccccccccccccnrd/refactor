// WheelEvent has no portable finger-up event. Lock the axis, emit one step,
// then wait for a pause, a reversal or a second push through the momentum tail.
export function wheelGesture() {
  let last = -Infinity, horizontal, travel = 0, direction = 0;
  let peak = 0, low = 0, previous = 0;
  return ({ deltaX, deltaY, deltaMode, timeStamp }) => {
    if (!deltaX && !deltaY) return 0;
    const gap = timeStamp - last;
    last = timeStamp;
    if (gap >= 50 || deltaMode) direction = travel = 0;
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
      // Require two rising samples: a single late spike is common on trackpads.
      const push = low <= peak * 0.65 && previous > low && speed > previous && speed >= low + 6;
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
    peak = low = previous = speed;
    direction = Math.sign(travel);
    travel = 0;
    return direction;
  };
}

export function swipe(dx, dy) {
  return Math.abs(dx) >= 24 && Math.abs(dx) > Math.abs(dy) ? -Math.sign(dx) : 0;
}
