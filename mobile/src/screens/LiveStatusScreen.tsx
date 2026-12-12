import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ComponentProps, useCallback, useEffect, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { openAppSettings } from '../call-permission';
import { Button, Centered } from '../components/ui';
import { batterySteps, liveSummary, type NativeLiveStatus } from '../lib/live-status';
import { liveStatusAvailable, nativeStatus, openBatterySettings } from '../live-status-native';
import { requestLivePermissions, startLiveStatus } from '../live-status';
import { useSession, useUser } from '../session';
import { colors } from '../theme';

type Icon = ComponentProps<typeof Ionicons>['name'];

function Point({ icon, color, children }: { icon: Icon; color: string; children: string }) {
  return (
    <View style={styles.point}>
      <Ionicons name={icon} size={20} color={color} style={styles.pointIcon} />
      <Text style={styles.pointText}>{children}</Text>
    </View>
  );
}

function Check({ ok, label, detail, testID }: { ok: boolean; label: string; detail: string; testID: string }) {
  return (
    <View style={styles.check} testID={testID}>
      <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={22} color={ok ? colors.green : colors.amber} />
      <View style={styles.flex}>
        <Text style={styles.checkLabel}>{label}</Text>
        <Text style={styles.checkDetail}>{detail}</Text>
      </View>
    </View>
  );
}

/**
 * Live status: what it shares, whether it's working on this phone, and how to keep
 * the phone from stopping it (permissions, battery saving, per-brand steps).
 */
export function LiveStatusScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { api } = useSession();
  const { apiUrl } = useUser();
  const [status, setStatus] = useState<NativeLiveStatus | null | undefined>(undefined);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setStatus(await nativeStatus());
    setNow(Date.now());
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    // Coming back from Settings: the answers may have changed.
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refresh();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);

  async function turnOn() {
    setBusy(true);
    setMessage(null);
    const result = await startLiveStatus(api, apiUrl, true);
    if (result === 'no_permission') setMessage('Without “Phone” access the app can’t tell when you’re on a call. Everything else keeps working. You can allow it in Settings → Apps → Precon Sump → Permissions → Phone.');
    else if (result === 'failed') setMessage('Couldn’t reach the server. Check your internet and try again.');
    await refresh();
    setBusy(false);
  }

  async function askNotifications() {
    await requestLivePermissions();
    await refresh();
  }

  if (status === undefined) return <Centered />;
  const summary = liveSummary(liveStatusAvailable ? status : null, now);
  const steps = batterySteps(status?.brand);
  const icon: Icon = summary.tone === 'on' ? 'radio' : summary.tone === 'warn' ? 'warning-outline' : 'radio-outline';
  const iconColor = summary.tone === 'on' ? colors.green : summary.tone === 'warn' ? colors.amber : colors.ink3;

  return (
    <ScrollView style={styles.page} contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 20 }]}>
      <Ionicons name={icon} size={56} color={iconColor} style={styles.icon} />
      <Text testID="live-status" style={styles.heading}>
        {summary.title}
      </Text>
      <Text style={styles.body}>{summary.detail}</Text>
      {message && (
        <Text testID="live-message" style={styles.message}>
          {message}
        </Text>
      )}

      {liveStatusAvailable && status && (!status.running || status.phoneState === false) && (
        <Button testID="live-turn-on" label="Turn on live status" icon="radio-outline" onPress={turnOn} busy={busy} style={styles.button} />
      )}

      <View style={styles.card}>
        <Text style={styles.subheading}>What it shares, while you’re logged in</Text>
        <Point icon="checkmark-circle" color={colors.green}>Whether your phone is idle, ringing or on a call, and since when</Point>
        <Point icon="checkmark-circle" color={colors.green}>Which lead, only when the other number is one of your leads</Point>
        <Text style={[styles.subheading, styles.gap]}>What it never shares</Text>
        <Point icon="close-circle" color={colors.red}>Any number that isn’t one of your leads: personal calls stay on your phone</Point>
        <Point icon="close-circle" color={colors.red}>What was said: nothing is recorded</Point>
        <Point icon="close-circle" color={colors.red}>Your location</Point>
        <Text style={styles.small}>
          Your admin sees it on the Live board. It stops when you log out. A notification shows while it’s on. Android names this permission “make and manage phone calls”: the app only uses it to know when a call starts and ends, and never makes or changes calls.
        </Text>
      </View>

      {liveStatusAvailable && status && (
        <View style={[styles.card, styles.cardGap]}>
          <Text style={styles.subheading}>On this phone</Text>
          <Check testID="check-phone" ok={status.phoneState !== false} label="Phone access" detail={status.phoneState !== false ? 'Allowed: the app can tell when a call starts and ends.' : 'Not allowed. Tap “Turn on live status”, or allow Phone in Settings.'} />
          <Check
            testID="check-calllog"
            ok={status.callLog !== false}
            label="Call logs"
            detail={status.callLog !== false ? 'Allowed: incoming calls from leads show the lead.' : 'Not allowed: incoming calls show without the lead. Turn on Call tracking to fix.'}
          />
          <Check testID="check-notifications" ok={status.notifications !== false} label="Notification" detail={status.notifications !== false ? 'Shown while live status is on.' : 'Hidden. Live status still works, but you won’t see that it’s on.'} />
          <Check
            testID="check-battery"
            ok={status.batteryUnrestricted === true}
            label="Battery saving"
            detail={status.batteryUnrestricted ? 'Not restricted: Android won’t stop it in the background.' : 'Restricted: the phone may stop live status when the app is in the background.'}
          />
          {status.notifications === false && <Button label="Allow the notification" tone="secondary" icon="notifications-outline" onPress={askNotifications} style={styles.button} />}
          {status.phoneState === false && <Button label="Open app settings" tone="secondary" icon="settings-outline" onPress={() => void openAppSettings()} style={styles.button} />}
          {!status.batteryUnrestricted && (
            <Button testID="live-battery" label="Allow running in the background" tone="secondary" icon="battery-charging-outline" onPress={() => void openBatterySettings().then(refresh)} style={styles.button} />
          )}
        </View>
      )}

      {liveStatusAvailable && (
        <View style={[styles.card, styles.cardGap]}>
          <Text style={styles.subheading}>Keep it running on {steps.name}</Text>
          {steps.steps.map((step, i) => (
            <View key={step} style={styles.point}>
              <Text style={styles.stepNumber}>{i + 1}.</Text>
              <Text style={styles.pointText}>{step}</Text>
            </View>
          ))}
          <Text style={styles.small}>Menu names differ a little between phone models and Android versions.</Text>
        </View>
      )}

      <Button testID="live-back" label="Done" tone="secondary" onPress={() => router.back()} style={styles.button} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  scroll: { padding: 18 },
  flex: { flex: 1 },
  icon: { alignSelf: 'center', marginTop: 6, marginBottom: 8 },
  heading: { fontSize: 23, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, color: colors.ink2, textAlign: 'center', marginTop: 8, marginBottom: 14 },
  message: { fontSize: 15, lineHeight: 22, color: colors.amber, textAlign: 'center', marginBottom: 12 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.line, padding: 14, marginTop: 4 },
  cardGap: { marginTop: 14 },
  subheading: { fontSize: 14, fontWeight: '700', color: colors.navy900, marginBottom: 8 },
  gap: { marginTop: 12 },
  point: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  pointIcon: { marginTop: 1 },
  pointText: { flex: 1, fontSize: 15, lineHeight: 21, color: colors.ink },
  stepNumber: { width: 18, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.blue },
  small: { fontSize: 13, lineHeight: 19, color: colors.ink3, marginTop: 6 },
  check: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  checkLabel: { fontSize: 15, fontWeight: '600', color: colors.ink },
  checkDetail: { fontSize: 13, lineHeight: 18, color: colors.ink3, marginTop: 1 },
  button: { marginTop: 12 },
});
