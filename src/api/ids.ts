import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Time-sortable id (ULID layout: 10 characters of milliseconds, 16 random).
 * Events sort in the order they were saved, which is what live polling
 * (SK > EVENT#<last seen id>) relies on.
 */
let lastMs = 0;
let seq = 0;

export function newId(now = Date.now()): string {
  // Two ids in the same millisecond must still sort in creation order, so the random tail is replaced by a counter.
  if (now <= lastMs) {
    now = lastMs;
    seq++;
  } else {
    lastMs = now;
    seq = 0;
  }
  let t = now;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = ALPHABET[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const rnd = randomBytes(16);
  let tail = '';
  for (let i = 0; i < 16; i++) tail += ALPHABET[rnd[i]! % 32];
  tail = String(seq).padStart(4, '0').replace(/./g, (c) => ALPHABET[Number(c)]!) + tail.slice(4);
  return time + tail;
}

export function slug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
