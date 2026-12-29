// Сховище налаштувань у тестах — офіційна імітація бібліотеки (дані в пам'яті).
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// Звук у тестах — імітація expo-audio: тести перевіряють, чи сигнал запущено, а не саме відтворення.
jest.mock('expo-audio', () => {
  const player = { seekTo: jest.fn(async () => undefined), play: jest.fn() };
  return { __esModule: true, createAudioPlayer: jest.fn(() => player), setAudioModeAsync: jest.fn(async () => undefined), __player: player };
});

// Ключ дії (`randomUUID`) у тестах — від Node: у тестовому середовищі немає рідного модуля expo-crypto.
jest.mock('expo-crypto', () => ({
  ...jest.requireActual<Record<string, unknown>>('expo-crypto'),
  randomUUID: () => (jest.requireActual<{ randomUUID: () => string }>('crypto')).randomUUID(),
  // Відбиток коду для видачі без звʼязку (PRD 8): SHA-256 від Node замість рідного модуля.
  digestStringAsync: async (_algorithm: string, data: string) =>
    (jest.requireActual<typeof import('crypto')>('crypto')).createHash('sha256').update(data, 'utf8').digest('hex'),
}));
