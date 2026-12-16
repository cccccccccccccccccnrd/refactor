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

test('sustained scrolling turns repeatedly without waiting for another swipe', () => {
  const send = replay();
  assert.deepEqual(send(Array(16).fill(38)), [1, 1]);
  assert.deepEqual(send(Array(16).fill(0), 200, -32), [-1, -1, -1]);
  assert.deepEqual(send([1, 1, 1], 0, -1), []);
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
  assert.deepEqual(send([3, 5, 8]), []);
  assert.deepEqual(send([4]), [1]);
  assert.deepEqual(send([0, 0, 0, 0], 200, -8), [-1]);
  assert.deepEqual(send([0, 0], 200, 1, 1), [1, 1]);
});

test('a short horizontal swipe and its fading momentum turn just once', () => {
  const send = replay();
  assert.deepEqual(send([12, 14, 25, 20, 16, 13, 10, 8, 6, 4, 2, 1]), [1]);
  assert.deepEqual(send([32, 50, 43, 33, 24], 200), [1]);
  assert.deepEqual(send([17, 9, 3], 49), []); // 65 ms since the last sample
  assert.deepEqual(send([-24, -45, -36, -28, -22, -18, -14, -10, -7, -5, -2], 200), [-1]);
});

test('jitter and a long tail cannot spend the original swipe distance again', () => {
  const send = replay();
  assert.deepEqual(send([22, 49, 42, 30, 31, 24, 17, 18, 12, 10, 9, 6, 3]), [1]);
  assert.deepEqual(send([25, 40, 39, 32, 33, 23, 22, 18, 18, 19, 13, 9, 5], 200), [1]);
  assert.deepEqual(send(Array(50).fill(4), 0), []);
  assert.deepEqual(send([0, 0, 0, 0], 200, -32), [-1]);
  assert.deepEqual(send(Array(30).fill(0), 0, -4), []);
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
