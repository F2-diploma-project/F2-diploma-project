import { CONFIDENCE_THRESHOLD, classifyItem } from './confidence.policy';

describe('ConfidencePolicy', () => {
  it('uses the 0.7 threshold', () => {
    expect(CONFIDENCE_THRESHOLD).toBe(0.7);
  });

  it.each([
    [0.699, 'pending_review'],
    [0.7, 'auto_accepted'],
    [0.701, 'auto_accepted'],
    [1, 'auto_accepted'],
    [0, 'pending_review'],
  ])('menu match with confidence %s -> %s', (confidence, expected) => {
    expect(classifyItem(confidence, true)).toBe(expected);
  });

  it('sends a confident item without a menu match to review', () => {
    expect(classifyItem(0.9, false)).toBe('pending_review');
    expect(classifyItem(1, false)).toBe('pending_review');
  });
});
