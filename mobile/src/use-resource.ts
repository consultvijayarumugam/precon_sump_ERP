import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { onLeadsChanged } from './data-events';
import { useSession } from './session';

/**
 * GETs a path whenever the screen comes into focus. Old data stays on screen
 * while refreshing, and if a refresh fails. A null path loads nothing (e.g. the
 * user lacks the tag for it).
 */
export function useResource<T>(path: string | null) {
  const { api } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (pulled: boolean) => {
      if (path === null) return;
      const run = ++latest.current;
      if (pulled) setRefreshing(true);
      try {
        const result = await api<T>(path);
        if (run === latest.current) {
          setData(result);
          setError(null);
        }
      } catch (err) {
        if (run === latest.current) setError(err instanceof Error ? err.message : 'Could not load this.');
      } finally {
        if (run === latest.current) setRefreshing(false);
      }
    },
    [api, path],
  );

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  // A call update saved over this screen: show it now.
  useEffect(() => onLeadsChanged(() => void load(false)), [load]);

  return { data, error, refreshing, refresh: useCallback(() => void load(true), [load]), reload: useCallback(() => void load(false), [load]) };
}
