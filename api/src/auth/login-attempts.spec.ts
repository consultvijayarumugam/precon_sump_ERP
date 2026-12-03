import { HttpException } from '@nestjs/common';
import { clientIp, LoginAttempts } from './login-attempts.js';

describe('login attempt limits', () => {
  let t = 0;
  const now = () => t;
  const MIN = 60_000;
  beforeEach(() => {
    t = 1_000_000;
  });
  const blocked = (a: LoginAttempts, email: string, ip: string) => {
    try {
      a.check(email, ip);
      return null;
    } catch (e) {
      return e as HttpException;
    }
  };

  it('5 wrong passwords for one account from one address: wait 15 minutes; right ones never count', () => {
    const a = new LoginAttempts(now);
    for (let i = 0; i < 4; i++) a.failed('Ravi@x.com', '1.1.1.1');
    expect(blocked(a, 'ravi@x.com', '1.1.1.1')).toBeNull();
    a.failed('ravi@x.com', '1.1.1.1');
    const e = blocked(a, 'ravi@x.com', '1.1.1.1')!;
    expect(e.getStatus()).toBe(429);
    expect((e.getResponse() as { message: string }).message).toMatch(/Try again in 15 minutes/);
    // Another account from that address, and this account from another address, still work.
    expect(blocked(a, 'meena@x.com', '1.1.1.1')).toBeNull();
    expect(blocked(a, 'ravi@x.com', '2.2.2.2')).toBeNull();
    t += 15 * MIN + 1;
    expect(blocked(a, 'ravi@x.com', '1.1.1.1')).toBeNull();
  });

  it('a correct password clears the count for that account and address', () => {
    const a = new LoginAttempts(now);
    for (let i = 0; i < 4; i++) a.failed('ravi@x.com', '1.1.1.1');
    a.succeeded('ravi@x.com', '1.1.1.1');
    for (let i = 0; i < 4; i++) a.failed('ravi@x.com', '1.1.1.1');
    expect(blocked(a, 'ravi@x.com', '1.1.1.1')).toBeNull();
  });

  it('one address trying many accounts, and one account from many addresses', () => {
    const a = new LoginAttempts(now);
    for (let i = 0; i < 30; i++) a.failed(`user${i}@x.com`, '9.9.9.9');
    expect(blocked(a, 'new@x.com', '9.9.9.9')?.getStatus()).toBe(429);
    expect(blocked(a, 'new@x.com', '8.8.8.8')).toBeNull();

    const b = new LoginAttempts(now);
    for (let i = 0; i < 50; i++) b.failed('boss@x.com', `10.0.${Math.floor(i / 4)}.${i}`);
    expect(blocked(b, 'boss@x.com', '7.7.7.7')?.getStatus()).toBe(429);
    t += 61 * MIN;
    expect(blocked(b, 'boss@x.com', '7.7.7.7')).toBeNull();
  });

  it('the wait shrinks as old failures leave the window', () => {
    const a = new LoginAttempts(now);
    for (let i = 0; i < 5; i++) {
      a.failed('ravi@x.com', '1.1.1.1');
      t += MIN;
    }
    // Oldest failure was 5 minutes ago: free in 10 minutes.
    expect(Math.round(a.waitMs('ravi@x.com', '1.1.1.1') / MIN)).toBe(10);
  });

  it('the visitor address: first X-Forwarded-For entry, else the socket', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '49.37.1.2, 172.21.0.3' } })).toBe('49.37.1.2');
    expect(clientIp({ headers: {}, socket: { remoteAddress: '::ffff:127.0.0.1' } })).toBe('127.0.0.1');
    expect(clientIp({ headers: {} })).toBe('unknown');
  });
});
