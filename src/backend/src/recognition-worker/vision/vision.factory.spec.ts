import { FakeVisionAdapter } from './fake-vision.adapter';
import { GeminiVisionAdapter } from './gemini-vision.adapter';
import { createVisionPort } from './vision.factory';

describe('createVisionPort', () => {
  it('returns the fake adapter for the fake provider, even when a key is present', () => {
    expect(createVisionPort({ VISION_PROVIDER: 'fake', GEMINI_API_KEY: 'k' })).toBeInstanceOf(FakeVisionAdapter);
  });

  it('returns the Gemini adapter for gemini with a key, without any network call', () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    expect(
      createVisionPort({
        VISION_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'test-key',
      }),
    ).toBeInstanceOf(GeminiVisionAdapter);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('refuses gemini without a key and does not leak anything into the message', () => {
    expect(() =>
      createVisionPort({
        VISION_PROVIDER: 'gemini',
        GEMINI_API_KEY: undefined,
      }),
    ).toThrow(/GEMINI_API_KEY/);
    expect(() => createVisionPort({ VISION_PROVIDER: 'gemini', GEMINI_API_KEY: '' })).toThrow(/GEMINI_API_KEY/);
  });
});
