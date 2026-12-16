// Start on light input, then pace sustained scrolling without queuing turns.
export function wheelGesture() {
  let last = -Infinity, turnedAt = -Infinity, horizontal, travel = 0, direction = 0;
  return ({ deltaX, deltaY, deltaMode, timeStamp }) => {
    if (!deltaX && !deltaY) return 0;
    if (timeStamp - last >= 50 || deltaMode) direction = travel = 0;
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
