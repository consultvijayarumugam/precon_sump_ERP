import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batterySteps, brandKey, deviceLabel, leadKeyMap, liveSummary } from './live-status.ts';

const NOW = 1_800_000_000_000;

test('the summary: unavailable, no permission, off, starting, quiet, battery, on', () => {
  assert.equal(liveSummary(null, NOW).title, 'Live status isn’t available');
  assert.equal(liveSummary({ running: true, phoneState: false }, NOW).tone, 'off');
  assert.deepEqual(liveSummary({ running: false, phoneState: true, lastError: 'No internet connection. Will try again.' }, NOW), {
    tone: 'off',
    title: 'Live status is off',
    detail: 'No internet connection. Will try again.',
  });
  assert.equal(liveSummary({ running: true, phoneState: true, lastOkAtMs: null }, NOW).title, 'Live status is starting');
  const quiet = liveSummary({ running: true, phoneState: true, lastOkAtMs: NOW - 9 * 60_000 }, NOW);
  assert.equal(quiet.tone, 'warn');
  assert.equal(quiet.detail, 'Last sent 9 min ago.');
  assert.equal(liveSummary({ running: true, phoneState: true, lastOkAtMs: NOW - 30_000, batteryUnrestricted: false }, NOW).tone, 'warn');
  assert.deepEqual(liveSummary({ running: true, phoneState: true, lastOkAtMs: NOW - 30_000, batteryUnrestricted: true }, NOW), {
    tone: 'on',
    title: 'Live status is on',
    detail: 'Last sent just now.',
  });
});

test('lead numbers by their last 10 digits, the same key as call tracking', () => {
  assert.deepEqual(
    leadKeyMap([
      { id: 'a', phone: '+91 98765 43210' },
      { id: 'b', phone: '09876500000' },
      { id: 'c', phone: '123' },
    ]),
    { '9876543210': 'a', '9876500000': 'b' },
  );
});

test('a device label for the admin', () => {
  assert.equal(deviceLabel('Xiaomi', 'Redmi Note 12'), 'Xiaomi Redmi Note 12');
  assert.equal(deviceLabel('samsung', 'SM-A155F'), 'Samsung SM-A155F');
  assert.equal(deviceLabel('OnePlus', 'OnePlus 11R'), 'OnePlus 11R');
  assert.equal(deviceLabel(undefined, 'Pixel 9'), 'Pixel 9');
});

test('battery steps by phone maker', () => {
  assert.equal(brandKey('Xiaomi'), 'xiaomi');
  assert.equal(brandKey('Redmi'), 'xiaomi');
  assert.equal(brandKey('POCO'), 'xiaomi');
  assert.equal(brandKey('vivo'), 'vivo');
  assert.equal(brandKey('iQOO'), 'vivo');
  assert.equal(brandKey('OPPO'), 'oppo');
  assert.equal(brandKey('realme'), 'realme');
  assert.equal(brandKey('samsung'), 'samsung');
  assert.equal(brandKey('Google'), 'other');
  for (const brand of ['Xiaomi', 'vivo', 'OPPO', 'realme', 'samsung', 'Google']) {
    const { name, steps } = batterySteps(brand);
    assert.ok(name.length > 0);
    assert.ok(steps.length >= 2, brand);
    assert.match(steps.at(-1)!, /Live status is on/);
  }
  assert.match(batterySteps('samsung').steps.join(' '), /Unrestricted/);
  assert.match(batterySteps('Xiaomi').steps.join(' '), /Autostart/);
});
