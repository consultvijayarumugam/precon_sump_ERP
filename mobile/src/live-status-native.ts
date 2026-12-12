// The app's live status service (modules/call-log, LiveStatusModule.kt). Absent in Expo Go or on iOS: then it's simply off.
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { NativeLiveStatus } from './lib/live-status';

interface LiveStatusNative {
  start(url: string, token: string, everySeconds: number): Promise<boolean>;
  stop(): Promise<null>;
  setLeads(leads: Record<string, string>): Promise<null>;
  setPendingLead(leadId: string | null): Promise<null>;
  status(): Promise<NativeLiveStatus>;
  openBatterySettings(): Promise<boolean>;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<LiveStatusNative>('PreconLiveStatus') : null;

export const liveStatusAvailable = native !== null;

/** Each call is guarded: live status must never break the app. */
async function safe<T>(fn: (n: LiveStatusNative) => Promise<T>, fallback: T): Promise<T> {
  if (!native) return fallback;
  try {
    return await fn(native);
  } catch {
    return fallback;
  }
}

export const nativeStart = (url: string, token: string, everySeconds: number) => safe((n) => n.start(url, token, everySeconds), false);
export const nativeStop = () => safe((n) => n.stop(), null);
export const nativeSetLeads = (leads: Record<string, string>) => safe((n) => n.setLeads(leads), null);
export const nativeSetPendingLead = (leadId: string | null) => safe((n) => n.setPendingLead(leadId), null);
export const nativeStatus = () => safe<NativeLiveStatus | null>((n) => n.status(), null);
export const openBatterySettings = () => safe((n) => n.openBatterySettings(), false);
