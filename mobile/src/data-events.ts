// "Something about the leads changed" (a call update saved from a sheet over any screen), so
// every open list and lead screen reloads at once instead of waiting to be revisited.
const listeners = new Set<() => void>();

export function emitLeadsChanged() {
  for (const l of listeners) l();
}

export function onLeadsChanged(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
