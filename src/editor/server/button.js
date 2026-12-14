// The print box's hardware print button.
//
// Any USB button that Linux sees as an input device works: a one-key USB keyboard, a foot pedal, an arcade button
// on a USB encoder, a macro pad. They all show up as /dev/input/event*; the stable name is under /dev/input/by-id/.
//
//   BUTTON_DEVICE=/dev/input/by-id/usb-…-event-kbd   the button (unset: no button, print with `npm run print`)
//   BUTTON_KEY=28                                     only this key code counts (default: any key). 28 = Enter;
//                                                     see linux/input-event-codes.h, or run with BUTTON_DEBUG=1
//   BUTTON_DEBUG=1                                    log every key code that comes in
//
// The server user needs read access to the device (on Raspberry Pi OS / Debian: the `input` group).
// The button is read without extra dependencies by decoding the kernel's input_event records directly.

import fs from 'node:fs';

const EV_KEY = 1;
const PRESS = 1; // value: 0 release, 1 press, 2 autorepeat
const DEBOUNCE_MS = 3000; // one press, one print, even if someone hammers it

// struct input_event is { struct timeval time; __u16 type; __u16 code; __s32 value; }:
// 24 bytes where long is 64-bit (arm64, x64), 16 bytes on 32-bit systems (armhf Raspberry Pi OS, ia32).
const EVENT_SIZE = ['arm', 'ia32'].includes(process.arch) ? 16 : 24;
const TIME_SIZE = EVENT_SIZE - 8;

export function startButton({ device, key, onPress }) {
  if (!device) {
    console.log('[button] none (set BUTTON_DEVICE); print on the box with `npm run print`');
    return () => {};
  }
  const wanted = key ? Number(key) : null;
  const debug = process.env.BUTTON_DEBUG === '1';
  let stream = null;
  let retry = null;
  let last = 0;
  let buf = Buffer.alloc(0);
  let stopped = false;

  const open = () => {
    retry = null;
    if (stopped) return;
    try {
      fs.accessSync(device, fs.constants.R_OK);
    } catch (e) {
      // not plugged in (yet), or no permission: keep trying, the button may be plugged in later
      if (!open.warned) console.warn(`[button] can't read ${device} (${e.code}); waiting for it…`);
      open.warned = true;
      retry = setTimeout(open, 2000);
      return;
    }
    open.warned = false;
    console.log(`[button] listening on ${device}${wanted != null ? ` for key ${wanted}` : ''}`);
    stream = fs.createReadStream(device);
    stream.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= EVENT_SIZE) {
        const type = buf.readUInt16LE(TIME_SIZE);
        const code = buf.readUInt16LE(TIME_SIZE + 2);
        const value = buf.readInt32LE(TIME_SIZE + 4);
        buf = buf.subarray(EVENT_SIZE);
        if (type !== EV_KEY || value !== PRESS) continue;
        if (debug) console.log(`[button] key ${code}`);
        if (wanted != null && code !== wanted) continue;
        const now = Date.now();
        if (now - last < DEBOUNCE_MS) continue;
        last = now;
        console.log('[button] pressed → printing');
        onPress();
      }
    });
    const reopen = (e) => {
      if (stopped || retry) return;
      console.warn(`[button] ${device} went away${e ? ` (${e.code || e.message})` : ''}; waiting for it…`);
      stream = null;
      buf = Buffer.alloc(0);
      retry = setTimeout(open, 2000);
    };
    stream.on('error', reopen);
    stream.on('close', () => reopen());
  };
  open();

  return () => {
    stopped = true;
    clearTimeout(retry);
    stream?.destroy();
  };
}
