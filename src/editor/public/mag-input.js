// Start on light input, then pace sustained scrolling without queuing turns.
export function wheelGesture() {
  let last = -Infinity, turnedAt = -Infinity, horizontal, travel = 0, direction = 0;
  let previous = 0, fading = 0;
  return ({ deltaX, deltaY, deltaMode, timeStamp }) => {
    if (!deltaX && !deltaY) return 0;
    const gap = timeStamp - last;
    // A delayed, smaller trackpad sample can still belong to the same swipe.
    if (deltaMode || gap >= 160 || (gap >= 50 && (!horizontal || Math.abs(deltaX) >= previous))) {
      direction = travel = 0;
    }
    last = timeStamp;
    if (!direction) {
      const axis = Math.abs(deltaX) > Math.abs(deltaY);
      if (axis !== horizontal) travel = 0;
      horizontal = axis;
    }
    const delta = horizontal ? deltaX : deltaY;
    if (deltaMode) return Math.sign(delta);
    if (!delta) return 0;
    if (direction * delta < 0 || travel * delta < 0) direction = travel = 0;
    const speed = Math.abs(delta);
    if (!direction || speed > previous) fading = 0;
    else if (speed < previous) fading++;
    previous = speed;
    // Don't turn on accumulated distance once the fingers have lifted.
    if (horizontal && fading >= 4) {
      travel = 0;
      return 0;
    }
    travel += delta;
    if (direction) {
      if (timeStamp - turnedAt < (horizontal ? 135 : 100)) return 0;
      if (Math.abs(travel) < (horizontal ? 150 : 80)) return 0;
    } else if (Math.abs(travel) < (horizontal ? 20 : 8)) return 0;
    turnedAt = timeStamp;
    direction = Math.sign(travel);
    travel = 0;
    return direction;
  };
}

export function swipe(dx, dy) {
  return Math.abs(dx) >= 18 && Math.abs(dx) > Math.abs(dy) ? -Math.sign(dx) : 0;
}
