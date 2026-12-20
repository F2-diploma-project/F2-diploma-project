import * as audio from 'expo-audio';
import { playNewOrderSound } from '../orderSound';

const mocked = audio as unknown as {
  createAudioPlayer: jest.Mock;
  setAudioModeAsync: jest.Mock;
  __player: { seekTo: jest.Mock; play: jest.Mock };
};

describe('сигнал нового замовлення', () => {
  it('грає з початку; плеєр і режим звуку налаштовуються один раз; беззвучний режим iOS сигнал глушить', async () => {
    playNewOrderSound();
    playNewOrderSound();
    await new Promise((r) => setImmediate(r));
    expect(mocked.createAudioPlayer).toHaveBeenCalledTimes(1);
    expect(mocked.setAudioModeAsync).toHaveBeenCalledWith({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' });
    expect(mocked.__player.seekTo).toHaveBeenCalledWith(0);
    expect(mocked.__player.play).toHaveBeenCalledTimes(2);
  });

  it('помилка відтворення не виходить назовні', async () => {
    mocked.__player.play.mockImplementationOnce(() => {
      throw new Error('no audio');
    });
    expect(() => playNewOrderSound()).not.toThrow();
    await new Promise((r) => setImmediate(r));
  });
});
