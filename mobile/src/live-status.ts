// Live status on this phone: turned on after login (for people who call leads), off at logout.
// Nothing here throws; a refusal or a missing native module just leaves it off.
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform, type Permission } from 'react-native';
import { request, type RequestOptions } from './api';
import { liveStatusAvailable, nativeSetLeads, nativeSetPendingLead, nativeStart, nativeStatus, nativeStop } from './live-status-native';
import { deviceLabel, leadKeyMap } from './lib/live-status';
import type { LeadNumber } from './lib/call-sync';

type Api = <T>(path: string, options?: RequestOptions) => Promise<T>;

const EXPLAINED_KEY = 'precon.liveStatus.explained';

export type LiveStart = 'on' | 'unavailable' | 'no_permission' | 'failed';

export async function phoneStateGranted(): Promise<boolean> {
  if (!liveStatusAvailable) return false;
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE);
  } catch {
    return false;
  }
}

/** Asks for "Phone" (to know when a call starts and ends) and, on Android 13+, notifications (to show it's on). */
export async function requestLivePermissions(): Promise<boolean> {
  if (!liveStatusAvailable) return false;
  try {
    const wanted: Permission[] = [PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE];
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) wanted.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    const result = await PermissionsAndroid.requestMultiple(wanted);
    return result[PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE] === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

let starting: Promise<LiveStart> | null = null;

/**
 * Gets a device token from the server and starts the service. Asks for permission only when `ask` is set.
 * Overlapping calls share one run: each start issues a new token and retires the last one.
 */
export function startLiveStatus(api: Api, apiUrl: string, ask = false): Promise<LiveStart> {
  starting ??= start(api, apiUrl, ask).finally(() => {
    starting = null;
  });
  return starting;
}

async function start(api: Api, apiUrl: string, ask: boolean): Promise<LiveStart> {
  if (!liveStatusAvailable) return 'unavailable';
  const allowed = (await phoneStateGranted()) || (ask && (await requestLivePermissions()));
  if (!allowed) return 'no_permission';
  try {
    const status = await nativeStatus();
    const started = await api<{ token: string; reportPath: string; everySeconds: number }>('/live/start', {
      method: 'POST',
      body: { device: deviceLabel(status?.brand, status?.model) || undefined },
    });
    return (await nativeStart(`${apiUrl}${started.reportPath}`, started.token, started.everySeconds)) ? 'on' : 'failed';
  } catch {
    return 'failed';
  }
}

/** On app open and on returning to it: restarts the service if Android stopped it. */
export async function keepLiveStatusRunning(api: Api, apiUrl: string): Promise<void> {
  if (starting) return; // a start is already on its way (e.g. back from a permission dialog)
  const status = await nativeStatus();
  if (!status || status.running) return;
  await startLiveStatus(api, apiUrl);
}

/** Logout (or a session the server ended): stop the service and tell the server. Never throws. */
export async function stopLiveStatus(apiUrl?: string, token?: string): Promise<void> {
  await nativeStop();
  if (apiUrl && token) await request(apiUrl, '/live/start', { method: 'DELETE', token, timeoutMs: 8000 }).catch(() => undefined);
}

/** Call tracking just fetched the user's lead numbers: the service uses them to recognise a lead's call. */
export function shareLeadNumbers(leads: LeadNumber[]) {
  if (liveStatusAvailable) void nativeSetLeads(leadKeyMap(leads));
}

/** The app is opening the dialer for this lead. */
export function markLiveLead(leadId: string | undefined) {
  if (liveStatusAvailable && leadId) void nativeSetPendingLead(leadId);
}

/** True only the first time, so the explanation screen opens by itself once. */
export async function firstTimeExplainingLive(): Promise<boolean> {
  try {
    if (await SecureStore.getItemAsync(EXPLAINED_KEY)) return false;
    await SecureStore.setItemAsync(EXPLAINED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}
