import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { Stack, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, ErrorBanner, inputStyle } from '../components/ui';
import {
  LANG_LABEL,
  pickVoice,
  questionToSend,
  recognitionProblem,
  SPEECH_LOCALE,
  STARTERS,
  TAMIL_VOICE_HELP,
  WORDS,
  type AssistantItem,
  type AssistantLang,
  type AssistantReply,
  type HeardProblem,
} from '../lib/assistant';
import { micNextStep } from '../lib/voice-notes';
import { useSession } from '../session';
import { colors, space } from '../theme';
import { useBottomPad } from '../use-bottom-pad';

// Remembered while the app is open, so coming back keeps the language and the voice setting.
let lastLang: AssistantLang = 'en';
let lastSpeak = true;

/**
 * "Precon", the voice assistant: tap the mic, ask about your leads, calls and follow-ups in
 * English or Tamil, and the answer is shown and read aloud. Speech is recognised and spoken
 * by the phone itself; the CRM server answers from fixed, read-only queries. Nothing listens
 * in the background: the mic is on only between a tap and the end of the question.
 */
export function AssistantScreen() {
  const pad = useBottomPad();
  const router = useRouter();
  const { api } = useSession();
  const [lang, setLangState] = useState<AssistantLang>(lastLang);
  const [speak, setSpeakState] = useState(lastSpeak);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<AssistantReply | null>(null);
  const [problem, setProblem] = useState<HeardProblem>(null);
  const [error, setError] = useState<string | null>(null);
  const [noTamilVoice, setNoTamilVoice] = useState(false);
  const [voices, setVoices] = useState<Speech.Voice[] | null>(null);
  // The final words of this listening session (sent once, when recognition ends).
  const finalText = useRef('');
  const asked = useRef(false);

  const setLang = (l: AssistantLang) => {
    lastLang = l;
    setLangState(l);
    setNoTamilVoice(false);
  };
  const setSpeak = (on: boolean) => {
    lastSpeak = on;
    setSpeakState(on);
    if (!on) void Speech.stop();
  };

  // The phone's text-to-speech voices (some phones list them only after a moment).
  useEffect(() => {
    let alive = true;
    const load = async (attempt: number) => {
      const list = await Speech.getAvailableVoicesAsync().catch(() => [] as Speech.Voice[]);
      if (!alive) return;
      if (list.length === 0 && attempt < 3) setTimeout(() => void load(attempt + 1), 700);
      else setVoices(list);
    };
    void load(0);
    return () => {
      alive = false;
      void Speech.stop();
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // not listening
      }
    };
  }, []);

  const say = useCallback(
    (r: AssistantReply) => {
      void Speech.stop();
      if (!speak) return;
      const voice = pickVoice(voices ?? [], r.lang);
      if (r.lang === 'ta' && !voice && voices !== null) {
        // Without a Tamil voice the phone would read Tamil letters badly or not at all: show how to add one.
        setNoTamilVoice(true);
        return;
      }
      Speech.speak(r.speech, { language: SPEECH_LOCALE[r.lang], voice: voice ?? undefined, rate: r.lang === 'ta' ? 0.95 : 1 });
    },
    [speak, voices],
  );

  const ask = useCallback(
    async (raw: string) => {
      const text = questionToSend(raw);
      if (!text) return;
      setBusy(true);
      setError(null);
      setProblem(null);
      setNoTamilVoice(false);
      setHeard(text);
      try {
        const r = await api<AssistantReply>('/assistant/ask', { method: 'POST', body: { text, lang } });
        setReply(r);
        setTyped('');
        say(r);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not get an answer. Try again.');
      } finally {
        setBusy(false);
      }
    },
    [api, lang, say],
  );

  useSpeechRecognitionEvent('start', () => setListening(true));
  useSpeechRecognitionEvent('result', (e) => {
    const t = e.results[0]?.transcript ?? '';
    setHeard(t);
    if (e.isFinal) finalText.current = t;
  });
  useSpeechRecognitionEvent('error', (e) => {
    setListening(false);
    setProblem(recognitionProblem(e.error, lang));
  });
  useSpeechRecognitionEvent('nomatch', () => {
    if (!finalText.current) setProblem(recognitionProblem('nomatch', lang));
  });
  useSpeechRecognitionEvent('end', () => {
    setListening(false);
    const t = finalText.current;
    if (t && !asked.current) {
      asked.current = true;
      void ask(t);
    }
  });

  async function startListening() {
    setProblem(null);
    setError(null);
    void Speech.stop();
    try {
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        setProblem(recognitionProblem('unavailable', lang));
        return;
      }
      // The same rule as voice notes: ask Android only while it still can; once blocked, offer Settings.
      const current = await ExpoSpeechRecognitionModule.getPermissionsAsync().catch(() => null);
      const step = micNextStep(current ? { granted: current.granted, canAskAgain: current.canAskAgain } : null);
      if (step === 'blocked') {
        setProblem(recognitionProblem('not-allowed', lang));
        return;
      }
      const permission = step === 'record' ? current! : await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setProblem(recognitionProblem('not-allowed', lang));
        return;
      }
      finalText.current = '';
      asked.current = false;
      setHeard('');
      ExpoSpeechRecognitionModule.start({ lang: SPEECH_LOCALE[lang], interimResults: true, continuous: false, maxAlternatives: 1, addsPunctuation: false });
    } catch {
      // Never crash over the mic: typing always works.
      setListening(false);
      setProblem(recognitionProblem('unavailable', lang));
    }
  }

  function stopListening() {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      setListening(false);
    }
  }

  const w = WORDS[lang];
  const open = (item: AssistantItem) => {
    if (item.leadId) router.push(`/lead/${item.leadId}`);
    else if (reply && !reply.answered) void ask(item.title); // an example question: ask it
  };

  return (
    <ScrollView testID="assistant" style={styles.page} contentContainerStyle={{ paddingBottom: pad }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Ask Precon' }} />

      <View style={styles.langRow} accessibilityRole="radiogroup" accessibilityLabel="Language">
        {(['en', 'ta'] as const).map((l) => (
          <Pressable
            key={l}
            testID={`assistant-lang-${l}`}
            onPress={() => setLang(l)}
            disabled={listening}
            style={[styles.langButton, lang === l && styles.langOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: lang === l }}
          >
            <Text style={[styles.langText, lang === l && styles.langTextOn]}>{LANG_LABEL[l]}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.micArea}>
        <Pressable
          testID="assistant-mic"
          onPress={listening ? stopListening : () => void startListening()}
          disabled={busy}
          style={({ pressed }) => [styles.mic, listening && styles.micOn, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={listening ? 'Stop listening' : 'Ask by voice'}
        >
          <Ionicons name={listening ? 'stop' : 'mic'} size={56} color="#FFFFFF" />
        </Pressable>
        <Text style={styles.micHint}>{busy ? w.thinking : listening ? w.listening : w.tapToSpeak}</Text>
      </View>

      {problem && (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{problem.message}</Text>
          {problem.offerSettings && <Button label="Open Settings" tone="secondary" icon="settings-outline" onPress={() => void Linking.openSettings()} style={styles.noticeButton} />}
        </View>
      )}

      <View style={styles.typeRow}>
        <TextInput
          testID="assistant-input"
          value={typed}
          onChangeText={setTyped}
          placeholder={w.typeHere}
          placeholderTextColor={colors.ink3}
          style={[inputStyle, styles.input]}
          returnKeyType="send"
          onSubmitEditing={() => void ask(typed)}
          maxLength={500}
          editable={!busy}
        />
        <Button testID="assistant-ask" label={w.ask} icon="send" onPress={() => void ask(typed)} disabled={!questionToSend(typed) || busy} style={styles.askButton} />
      </View>

      <View style={styles.speakRow}>
        <Ionicons name="volume-high-outline" size={20} color={colors.ink2} />
        <Text style={styles.speakText}>{w.speakAnswers}</Text>
        <Switch testID="assistant-speak" value={speak} onValueChange={setSpeak} />
      </View>

      <ErrorBanner message={error} />

      {(heard || busy) && (
        <View style={styles.card}>
          <Text style={styles.label}>{w.youAsked}</Text>
          <Text testID="assistant-heard" style={styles.question}>
            {heard || '…'}
          </Text>
        </View>
      )}

      {busy && <ActivityIndicator color={colors.blue} style={styles.spinner} />}

      {reply && !busy && (
        <View style={styles.card}>
          <View style={styles.answerHead}>
            <Text testID="assistant-answer" style={styles.answer}>
              {reply.text}
            </Text>
            {speak && (
              <Pressable onPress={() => say(reply)} style={styles.replay} accessibilityRole="button" accessibilityLabel="Read the answer again">
                <Ionicons name="volume-medium" size={24} color={colors.blue} />
              </Pressable>
            )}
          </View>
          {reply.items?.map((item, i) => (
            <Pressable
              key={`${item.leadId ?? item.title}-${i}`}
              testID={item.leadId ? `assistant-lead-${item.leadId}` : `assistant-item-${i}`}
              onPress={() => open(item)}
              disabled={!item.leadId && reply.answered}
              style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              accessibilityRole={item.leadId || !reply.answered ? 'button' : 'text'}
            >
              <View style={styles.flex}>
                <Text style={styles.itemTitle}>{item.title}</Text>
                {item.detail ? <Text style={styles.itemDetail}>{item.detail}</Text> : null}
              </View>
              {(item.leadId || !reply.answered) && <Ionicons name="chevron-forward" size={18} color={colors.ink3} />}
            </Pressable>
          ))}
        </View>
      )}

      {noTamilVoice && (
        <View style={styles.notice} testID="assistant-no-tamil-voice">
          <Text style={styles.noticeTitle}>{TAMIL_VOICE_HELP.title}</Text>
          <Text style={styles.noticeText}>{TAMIL_VOICE_HELP.body}</Text>
          <Text style={styles.noticeText}>{TAMIL_VOICE_HELP.bodyTa}</Text>
        </View>
      )}

      {!reply && !busy && (
        <View style={styles.card}>
          <Text style={styles.label}>{w.tryAsking}</Text>
          {STARTERS[lang].map((s) => (
            <Pressable key={s} onPress={() => void ask(s)} style={({ pressed }) => [styles.item, pressed && styles.pressed]} accessibilityRole="button">
              <Text style={[styles.itemTitle, styles.flex]}>{s}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.ink3} />
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  flex: { flex: 1 },
  pressed: { backgroundColor: colors.tint },
  langRow: { flexDirection: 'row', margin: 12, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 4 },
  langButton: { flex: 1, minHeight: space.tap, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  langOn: { backgroundColor: colors.blue },
  langText: { fontSize: 16, fontWeight: '700', color: colors.ink2 },
  langTextOn: { color: '#FFFFFF' },
  micArea: { alignItems: 'center', paddingVertical: 12 },
  mic: { width: 132, height: 132, borderRadius: 66, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', elevation: 4 },
  micOn: { backgroundColor: colors.red },
  micHint: { marginTop: 12, fontSize: 16, fontWeight: '600', color: colors.ink2, textAlign: 'center', paddingHorizontal: 16 },
  typeRow: { flexDirection: 'row', gap: 8, marginHorizontal: 12, marginTop: 8 },
  input: { flex: 1 },
  askButton: { minHeight: space.tap, paddingHorizontal: 14 },
  speakRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 10 },
  speakText: { flex: 1, fontSize: 14, color: colors.ink2 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.line, marginHorizontal: 12, marginTop: 12, padding: 14 },
  label: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, color: colors.ink3, marginBottom: 4 },
  question: { fontSize: 17, color: colors.ink, fontStyle: 'italic' },
  spinner: { marginTop: 16 },
  answerHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  answer: { flex: 1, fontSize: 18, lineHeight: 26, color: colors.ink, fontWeight: '600' },
  replay: { width: space.tap, height: space.tap, alignItems: 'center', justifyContent: 'center', marginTop: -10, marginRight: -10 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: space.tap, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, marginTop: 4 },
  itemTitle: { fontSize: 16, fontWeight: '600', color: colors.ink },
  itemDetail: { fontSize: 13, color: colors.ink3, marginTop: 1 },
  notice: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D', borderWidth: 1, borderRadius: 12, marginHorizontal: 12, marginTop: 10, padding: 12, gap: 6 },
  noticeTitle: { fontSize: 15, fontWeight: '700', color: colors.amber },
  noticeText: { fontSize: 14, lineHeight: 20, color: colors.ink },
  noticeButton: { alignSelf: 'flex-start', minHeight: space.tap, marginTop: 4 },
});
