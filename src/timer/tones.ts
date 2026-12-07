/** Timer alert tones. Each ships both as an in-app sample and as a notification sound of the same name. */
export type ToneId = 'beep' | 'chime' | 'bell' | 'alarm' | 'digital';

/** `ms` is the sample's length, so whatever is said after the bell can wait for it to stop. */
export type Tone = { id: ToneId; label: string; source: number; notificationSound: string; ms: number };

export const TONES: Tone[] = [
  { id: 'beep', label: 'Beep', source: require('../../assets/sounds/beep.wav'), notificationSound: 'beep.wav', ms: 680 },
  { id: 'chime', label: 'Chime', source: require('../../assets/sounds/chime.wav'), notificationSound: 'chime.wav', ms: 1900 },
  { id: 'bell', label: 'Bell', source: require('../../assets/sounds/bell.wav'), notificationSound: 'bell.wav', ms: 1600 },
  { id: 'alarm', label: 'Alarm', source: require('../../assets/sounds/alarm.wav'), notificationSound: 'alarm.wav', ms: 1080 },
  { id: 'digital', label: 'Digital', source: require('../../assets/sounds/digital.wav'), notificationSound: 'digital.wav', ms: 580 },
];

/** One second of digital silence, looped while a timer runs to keep the audio session alive. */
export const SILENCE = require('../../assets/sounds/silence.wav');

export const DEFAULT_TONE: ToneId = 'beep';

export function isToneId(value: string | null): value is ToneId {
  return TONES.some((t) => t.id === value);
}
