// Сховище налаштувань у тестах — офіційна імітація бібліотеки (дані в пам'яті).
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// Звук у тестах — імітація expo-audio: тести перевіряють, чи сигнал запущено, а не саме відтворення.
jest.mock('expo-audio', () => {
  const player = { seekTo: jest.fn(async () => undefined), play: jest.fn() };
  return { __esModule: true, createAudioPlayer: jest.fn(() => player), setAudioModeAsync: jest.fn(async () => undefined), __player: player };
});
