// Live status: rules that don't need the phone (tested in live-status.test.ts).
import type { LeadNumber } from './call-sync.ts';

/** Same rule as phoneKey in call-sync.ts and the native service: the last 10 digits. */
const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);

/** What the native service reports about itself (LiveStatusModule.status). */
export interface NativeLiveStatus {
  running: boolean;
  enabled?: boolean;
  state?: 'IDLE' | 'RINGING' | 'ON_CALL';
  sinceMs?: number;
  onLead?: boolean;
  lastOkAtMs?: number | null;
  lastError?: string | null;
  phoneState?: boolean;
  callLog?: boolean;
  notifications?: boolean;
  batteryUnrestricted?: boolean;
  brand?: string;
  model?: string;
  sdk?: number;
}

export type LiveTone = 'on' | 'warn' | 'off';

/** The server marks a phone "not reporting" after this long without a word. */
export const OFFLINE_AFTER_MS = 5 * 60 * 1000;

/** One line for the home screen pill and the settings screen's heading. */
export function liveSummary(s: NativeLiveStatus | null, now: number): { tone: LiveTone; title: string; detail: string } {
  if (!s) return { tone: 'off', title: 'Live status isn’t available', detail: 'This version of the app can’t share your call status.' };
  if (s.phoneState === false) return { tone: 'off', title: 'Live status is off', detail: 'Allow “Phone” access so the app can tell when you’re on a call.' };
  if (!s.running) return { tone: 'off', title: 'Live status is off', detail: s.lastError ?? 'Tap to turn it on.' };
  const quiet = s.lastOkAtMs ? now - s.lastOkAtMs : null;
  if (quiet === null) return { tone: 'warn', title: 'Live status is starting', detail: s.lastError ?? 'Connecting to the server…' };
  if (quiet > OFFLINE_AFTER_MS) return { tone: 'warn', title: 'Live status can’t reach the server', detail: s.lastError ?? `Last sent ${agoWords(quiet)}.` };
  if (s.batteryUnrestricted === false) return { tone: 'warn', title: 'Live status is on', detail: 'Battery saving may stop it in the background. Tap to fix.' };
  return { tone: 'on', title: 'Live status is on', detail: `Last sent ${agoWords(quiet)}.` };
}

export function agoWords(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/** The user's leads by number key (last 10 digits), for the service to recognise a lead's call. */
export function leadKeyMap(leads: LeadNumber[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const lead of leads) {
    const key = phoneKey(lead.phone);
    if (key.length >= 6) map[key] = lead.id;
  }
  return map;
}

/** "Xiaomi Redmi Note 12" (sent to the server so the admin can tell phones apart). */
export function deviceLabel(brand?: string, model?: string): string {
  const b = (brand ?? '').trim();
  const m = (model ?? '').trim();
  if (!b) return m.slice(0, 120);
  const label = m.toLowerCase().startsWith(b.toLowerCase()) ? m : `${b.charAt(0).toUpperCase()}${b.slice(1)} ${m}`.trim();
  return label.slice(0, 120);
}

export type BrandKey = 'xiaomi' | 'vivo' | 'oppo' | 'realme' | 'samsung' | 'oneplus' | 'other';

/** Phone makers group their battery settings differently; Redmi and Poco are Xiaomi, iQOO is Vivo. */
export function brandKey(brand?: string): BrandKey {
  const b = (brand ?? '').toLowerCase();
  if (/xiaomi|redmi|poco/.test(b)) return 'xiaomi';
  if (/vivo|iqoo/.test(b)) return 'vivo';
  if (/oppo/.test(b)) return 'oppo';
  if (/realme/.test(b)) return 'realme';
  if (/samsung/.test(b)) return 'samsung';
  if (/oneplus/.test(b)) return 'oneplus';
  return 'other';
}

const COMMON_LAST = 'Open the app once after changing these, then check this screen says “Live status is on”.';

/** Steps so the phone doesn't stop live status in the background. */
export function batterySteps(brand?: string): { name: string; steps: string[] } {
  switch (brandKey(brand)) {
    case 'xiaomi':
      return {
        name: 'Xiaomi, Redmi or Poco',
        steps: [
          'Settings → Apps → Manage apps → Precon Sump.',
          'Turn on Autostart.',
          'Battery saver → No restrictions.',
          'Open Recent apps, press and hold Precon Sump, tap the lock icon so it isn’t cleared.',
          COMMON_LAST,
        ],
      };
    case 'vivo':
      return {
        name: 'Vivo or iQOO',
        steps: [
          'Settings → Battery → Background power consumption management → Precon Sump → Allow (or Don’t restrict).',
          'Settings → Apps → Autostart (or i Manager → App manager → Autostart manager) → turn on Precon Sump.',
          'Open Recent apps, pull Precon Sump down to lock it.',
          COMMON_LAST,
        ],
      };
    case 'oppo':
      return {
        name: 'Oppo',
        steps: [
          'Settings → Battery → More settings → Optimise battery use → Precon Sump → Don’t optimise.',
          'Settings → Apps → App management → Precon Sump → Battery usage → Allow background activity, Allow auto launch.',
          'Open Recent apps, tap the ⋮ on Precon Sump → Lock.',
          COMMON_LAST,
        ],
      };
    case 'realme':
      return {
        name: 'Realme',
        steps: [
          'Settings → Apps → App management → Precon Sump → Battery usage → turn on Allow background activity and Allow auto launch.',
          'Settings → Battery → turn off Smart power saving for the app, if shown.',
          'Open Recent apps, tap the ⋮ on Precon Sump → Lock.',
          COMMON_LAST,
        ],
      };
    case 'samsung':
      return {
        name: 'Samsung',
        steps: [
          'Settings → Apps → Precon Sump → Battery → Unrestricted.',
          'Settings → Battery → Background usage limits → make sure Precon Sump is not in Sleeping apps or Deep sleeping apps (add it to Never sleeping apps).',
          COMMON_LAST,
        ],
      };
    case 'oneplus':
      return {
        name: 'OnePlus',
        steps: ['Settings → Apps → Precon Sump → Battery → Unrestricted (or Don’t optimise), and allow Auto launch.', 'Open Recent apps and lock Precon Sump.', COMMON_LAST],
      };
    default:
      return {
        name: 'Your phone',
        steps: ['Settings → Apps → Precon Sump → Battery → Unrestricted (or Don’t optimise).', 'If there is an Autostart or Auto launch setting, turn it on for Precon Sump.', COMMON_LAST],
      };
  }
}
