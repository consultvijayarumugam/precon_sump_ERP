// Slows down password guessing on POST /auth/login. Only FAILED attempts count, so people who
// type their password right are never held up. Three limits, each over a sliding window:
//  - one account from one address: 5 failures in 15 minutes (the usual case: someone guessing);
//  - one address, any accounts:     30 failures in 15 minutes (trying many accounts);
//  - one account, any addresses:    50 failures in an hour (guessing spread over many addresses).
// A correct password clears that account-and-address count. Kept in memory: the API runs as
// one process, and a restart simply forgets old failures (it never locks anyone out longer).
import { HttpException, HttpStatus } from '@nestjs/common';

interface Rule {
  max: number;
  windowMs: number;
}

export const LOGIN_RULES = {
  accountAddress: { max: 5, windowMs: 15 * 60_000 },
  address: { max: 30, windowMs: 15 * 60_000 },
  account: { max: 50, windowMs: 60 * 60_000 },
} satisfies Record<string, Rule>;

/** Never hold more than this many keys (oldest dropped first), so a flood can't eat memory. */
const MAX_KEYS = 20_000;

export class LoginAttempts {
  private readonly failures = new Map<string, number[]>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly rules = LOGIN_RULES,
  ) {}

  private keys(email: string, ip: string): [string, Rule][] {
    const e = email.trim().toLowerCase();
    return [
      [`ea:${e}|${ip}`, this.rules.accountAddress],
      [`a:${ip}`, this.rules.address],
      [`e:${e}`, this.rules.account],
    ];
  }

  private recent(key: string, windowMs: number): number[] {
    const since = this.now() - windowMs;
    const list = (this.failures.get(key) ?? []).filter((t) => t > since);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  /** Milliseconds until another attempt is allowed (0 = go ahead). */
  waitMs(email: string, ip: string): number {
    let wait = 0;
    for (const [key, rule] of this.keys(email, ip)) {
      const list = this.recent(key, rule.windowMs);
      if (list.length >= rule.max) {
        // Allowed again once enough of the oldest failures have left the window.
        const freeAt = list[list.length - rule.max] + rule.windowMs;
        wait = Math.max(wait, freeAt - this.now());
      }
    }
    return wait;
  }

  /** Throws 429 with a plain message when this attempt must wait. */
  check(email: string, ip: string) {
    const wait = this.waitMs(email, ip);
    if (wait > 0) {
      const minutes = Math.max(1, Math.ceil(wait / 60_000));
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}. Forgotten it? Ask your admin for a new password.`,
          retryAfterSeconds: Math.ceil(wait / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  failed(email: string, ip: string) {
    for (const [key, rule] of this.keys(email, ip)) {
      const list = this.recent(key, rule.windowMs);
      list.push(this.now());
      this.failures.delete(key); // re-insert: Map order is then oldest-used first
      this.failures.set(key, list);
    }
    while (this.failures.size > MAX_KEYS) this.failures.delete(this.failures.keys().next().value!);
  }

  /** The right password: forget this account's failures from this address. */
  succeeded(email: string, ip: string) {
    this.failures.delete(this.keys(email, ip)[0][0]);
  }
}

/**
 * The visitor's address. Requests come through Traefik and the web app's proxy, which each
 * add to X-Forwarded-For; Traefik drops any X-Forwarded-For a visitor sends, so the first
 * entry is the real visitor. Without the header (direct calls, tests) it's the socket address.
 */
export function clientIp(req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }): string {
  const xff = req.headers['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  return (first || req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
}
