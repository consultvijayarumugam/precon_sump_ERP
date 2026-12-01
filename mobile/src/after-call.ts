// The call placed from a lead that's waiting for its after-call update. Kept in secure
// storage, so Android closing the app during a long call doesn't lose it.
import * as SecureStore from 'expo-secure-store';
import type { PlacedCall } from './lib/after-call';

const key = (userId: string) => `precon.placedCall.${userId}`;

export async function rememberPlacedCall(userId: string, call: PlacedCall) {
  await SecureStore.setItemAsync(key(userId), JSON.stringify(call)).catch(() => undefined);
}

export async function takePlacedCall(userId: string): Promise<PlacedCall | null> {
  try {
    const saved = await SecureStore.getItemAsync(key(userId));
    if (!saved) return null;
    await SecureStore.deleteItemAsync(key(userId));
    return JSON.parse(saved) as PlacedCall;
  } catch {
    return null;
  }
}
