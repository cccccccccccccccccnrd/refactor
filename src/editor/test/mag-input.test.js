import test from 'node:test';
import assert from 'node:assert/strict';
import { wheelGesture, swipe } from '../public/mag-input.js';

function replay() {
  const read = wheelGesture();
  let timeStamp = 0;
  return (xs, gap = 0, deltaY = 0, deltaMode = 0) => {
    timeStamp += gap;
    return xs.map(deltaX => {
      timeStamp += 16;
      return read({ deltaX, deltaY, deltaMode, timeStamp });
    }).filter(Boolean);
  };
}

test('one turn for sustained travel, noisy momentum and diagonal drift', () => {
  const send = replay();
  assert.deepEqual(send(Array(50).fill(38)), [1]);
  assert.deepEqual(send([7, 20, 45, 38, 26, 17, 40, 12, 8, 4, 2], 200), [1]);
  assert.deepEqual(send([2, 1, 0, 0], 0, -13), []);
});

test('uneven or delayed momentum cannot spend the same swipe twice', () => {
  const send = replay();
  assert.deepEqual(send([30, 52, 40, 27, 13, 16, 21, 15, 7]), [1]);
  assert.deepEqual(send([30, 52, 40, 27, 13], 200), [1]);
  assert.deepEqual(send([8, 7, 5, 4], 49), []);
  assert.deepEqual(send([32, 50, 43, 33, 24], 200), [1]);
  assert.deepEqual(send([17, 9, 3], 49), []);
});

test('repeated pushes can interrupt momentum without waiting for a turn to finish', () => {
  const send = replay();
  assert.deepEqual(send([5, 12, 22, 32, 28, 21, 17, 22, 32, 38, 31, 20, 10]), [1, 1]);
  assert.deepEqual(send([-24, -33, -17, -8]), [-1]);
  assert.deepEqual(send([55], 40), [1]);
  assert.deepEqual(send([55], 40), [1]);
});

test('small motion accumulates; vertical scrolling and discrete wheel notches work', () => {
  const send = replay();
  assert.deepEqual(send([3, 5]), []);
  assert.deepEqual(send([4]), [1]);
  assert.deepEqual(send([0, 0, 0, 0], 200, -8), [-1]);
  assert.deepEqual(send([0, 0], 200, 1, 1), [1, 1]);
});

test('a stray vertical pixel cannot lock out a horizontal gesture', () => {
  const send = replay();
  assert.deepEqual(send([0], 0, 1), []);
  assert.deepEqual(send([4, 10, 20, 14]), [1]);
});

test('direct swipes use net horizontal displacement, not release velocity', () => {
  assert.equal(swipe(-60, 3), 1);
  assert.equal(swipe(60, 3), -1);
  assert.equal(swipe(17, 0), 0);
  assert.equal(swipe(18, 0), -1);
  assert.equal(swipe(36, 90), 0);
});
