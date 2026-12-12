import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { checkCallPermission, firstTimeExplaining } from './call-permission';
import { consumeCallPlaced, syncCalls } from './call-sync';
import { firstTimeExplainingLive, keepLiveStatusRunning, phoneStateGranted, startLiveStatus } from './live-status';
import { liveStatusAvailable } from './live-status-native';
import { useSession, useUser } from './session';

const RETRY_MS = 60_000;
/** Android can take a few seconds after hang-up to write the call to its log. */
const AFTER_CALL_DELAYS_MS = [5_000, 15_000];

/** Keeps the phone's work calls flowing to the server while the app is open (for roles that call leads). */
export function useCallSync(enabled = true) {
  const router = useRouter();
  const { api } = useSession();
  const { user, apiUrl } = useUser();
  const userId = user.id;

  useEffect(() => {
    if (!enabled) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let alive = true;

    const later = (fn: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
    };

    const sync = async () => {
      const result = await syncCalls(api, userId);
      if (alive && result.status === 'failed' && AppState.currentState === 'active') later(() => void sync(), RETRY_MS);
    };

    void (async () => {
      if ((await checkCallPermission()) === 'denied' && (await firstTimeExplaining()) && alive) {
        router.push('/call-tracking'); // live status is explained on a later launch, one screen at a time
        return;
      }
      if (alive) void sync();
      // Live status: on by itself once "Phone" access is allowed; explained once before asking.
      if (!alive || !liveStatusAvailable) return;
      if (await phoneStateGranted()) void startLiveStatus(api, apiUrl);
      else if ((await firstTimeExplainingLive()) && alive) router.push('/live-status');
    })();

    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void sync();
      void keepLiveStatusRunning(api, apiUrl);
      if (consumeCallPlaced()) for (const delay of AFTER_CALL_DELAYS_MS) later(() => void sync(), delay);
    });

    return () => {
      alive = false;
      subscription.remove();
      for (const timer of timers) clearTimeout(timer);
    };
  }, [api, apiUrl, userId, router, enabled]);
}
