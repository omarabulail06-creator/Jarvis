import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  AudioModule,
  RecordingPresets,
  createAudioPlayer,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import * as Speech from 'expo-speech';

// Address of the Jarvis server on your computer, e.g. http://192.168.1.20:8787
// Set it in app/.env as EXPO_PUBLIC_JARVIS_SERVER_URL.
const SERVER_URL = process.env.EXPO_PUBLIC_JARVIS_SERVER_URL ?? 'http://192.168.1.20:8787';

type Turn = { role: 'user' | 'assistant'; content: string };
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

const STATUS_TEXT: Record<Phase, string> = {
  idle: 'Tap to speak',
  listening: 'Listening… tap when done',
  thinking: 'Thinking…',
  speaking: 'Speaking… tap to stop',
};

export default function App() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [phase, setPhase] = useState<Phase>('idle');
  const [history, setHistory] = useState<Turn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    (async () => {
      const { granted } = await AudioModule.requestRecordingPermissionsAsync();
      if (!granted) setError('Microphone permission is needed for Jarvis to hear you.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    })();
  }, []);

  // Glow animation for the "arc reactor" button.
  useEffect(() => {
    const active = phase !== 'idle';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: active ? 600 : 1800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: active ? 600 : 1800, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, pulse]);

  function stopSpeaking() {
    playerRef.current?.pause();
    playerRef.current?.release();
    playerRef.current = null;
    Speech.stop();
    setPhase('idle');
  }

  async function startListening() {
    setError(null);
    await recorder.prepareToRecordAsync();
    recorder.record();
    setPhase('listening');
  }

  async function finishListening() {
    await recorder.stop();
    const uri = recorder.uri;
    if (!uri) {
      setPhase('idle');
      return;
    }
    setPhase('thinking');
    try {
      const form = new FormData();
      // React Native's FormData accepts a { uri, name, type } file object.
      form.append('audio', { uri, name: 'speech.m4a', type: 'audio/mp4' } as unknown as Blob);
      form.append('history', JSON.stringify(history));

      const res = await fetch(`${SERVER_URL}/talk`, { method: 'POST', body: form });
      const data = (await res.json()) as {
        transcript?: string;
        reply?: string;
        audioUrl?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `Server error ${res.status}`);
      if (!data.transcript || !data.reply) {
        setPhase('idle');
        return;
      }

      setHistory((h) => [
        ...h,
        { role: 'user', content: data.transcript! },
        { role: 'assistant', content: data.reply! },
      ]);
      speak(data.reply, data.audioUrl ?? null);
    } catch (e) {
      setError(
        `Couldn't reach Jarvis at ${SERVER_URL}. Is the server running and the phone on the same Wi-Fi? (${
          e instanceof Error ? e.message : String(e)
        })`,
      );
      setPhase('idle');
    }
  }

  function speak(text: string, audioUrl: string | null) {
    setPhase('speaking');
    if (audioUrl) {
      const player = createAudioPlayer(audioUrl);
      playerRef.current = player;
      player.addListener('playbackStatusUpdate', (status) => {
        if (status.didJustFinish) {
          player.release();
          if (playerRef.current === player) playerRef.current = null;
          setPhase('idle');
        }
      });
      player.play();
    } else {
      // Fallback: the phone's built-in British English voice.
      Speech.speak(text, {
        language: 'en-GB',
        pitch: 0.9,
        rate: 1.0,
        onDone: () => setPhase('idle'),
        onStopped: () => setPhase('idle'),
        onError: () => setPhase('idle'),
      });
    }
  }

  function onPress() {
    if (phase === 'idle') startListening();
    else if (phase === 'listening') finishListening();
    else if (phase === 'speaking') stopSpeaking();
  }

  const glowScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] });
  const glowOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.8] });
  const ringColor = phase === 'listening' ? '#ff5a4e' : '#4fd8ff';

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <Text style={styles.title}>J.A.R.V.I.S.</Text>

      <ScrollView style={styles.log} contentContainerStyle={{ paddingBottom: 16 }}>
        {history.length === 0 && (
          <Text style={styles.hint}>Tap the reactor and ask me anything.</Text>
        )}
        {history.map((t, i) => (
          <Text key={i} style={t.role === 'user' ? styles.userLine : styles.jarvisLine}>
            {t.role === 'user' ? 'You: ' : 'Jarvis: '}
            {t.content}
          </Text>
        ))}
      </ScrollView>

      {error && <Text style={styles.error}>{error}</Text>}

      <View style={styles.reactorArea}>
        <Animated.View
          style={[
            styles.glow,
            { borderColor: ringColor, transform: [{ scale: glowScale }], opacity: glowOpacity },
          ]}
        />
        <Pressable
          onPress={onPress}
          disabled={phase === 'thinking'}
          style={[styles.reactor, { borderColor: ringColor }]}
          accessibilityRole="button"
          accessibilityLabel={STATUS_TEXT[phase]}
        >
          {phase === 'thinking' ? (
            <ActivityIndicator color="#4fd8ff" size="large" />
          ) : (
            <View style={[styles.core, { backgroundColor: ringColor }]} />
          )}
        </Pressable>
      </View>
      <Text style={styles.status}>{STATUS_TEXT[phase]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#05080d', paddingTop: 48, paddingHorizontal: 20 },
  title: { color: '#4fd8ff', fontSize: 26, letterSpacing: 6, textAlign: 'center', fontWeight: '300' },
  log: { flex: 1, marginTop: 20 },
  hint: { color: '#5d7a8c', textAlign: 'center', marginTop: 40 },
  userLine: { color: '#9fb3c2', marginVertical: 6, fontSize: 15 },
  jarvisLine: { color: '#e6f7ff', marginVertical: 6, fontSize: 16 },
  error: { color: '#ff8a80', textAlign: 'center', marginBottom: 8 },
  reactorArea: { alignItems: 'center', justifyContent: 'center', height: 220 },
  glow: { position: 'absolute', width: 190, height: 190, borderRadius: 95, borderWidth: 10 },
  reactor: {
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0b1520',
  },
  core: { width: 56, height: 56, borderRadius: 28, opacity: 0.9 },
  status: { color: '#7fa8bf', textAlign: 'center', marginBottom: 36, fontSize: 15 },
});
