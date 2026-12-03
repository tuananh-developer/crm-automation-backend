import { assessPhoneNormalization } from './phone-normalization.util.js';

describe('assessPhoneNormalization', () => {
  it('rejects an incomplete +1 number without proposing an auto-fix', () => {
    const result = assessPhoneNormalization('+1-555-1010');

    expect(result).toEqual({
      digitCount: 8,
      normalizedValue: null,
      isPlausible: false,
      reason:
        'A +1 North American number must contain exactly 11 digits including country code; this value contains 8.',
    });
  });

  it('allows formatting-only normalization for a complete +1 number', () => {
    const result = assessPhoneNormalization('+1 (415) 555-0102');

    expect(result.digitCount).toBe(11);
    expect(result.normalizedValue).toBe('+14155550102');
    expect(result.isPlausible).toBe(true);
  });

  it('allows a plausible international number without assuming its country plan', () => {
    const result = assessPhoneNormalization('+84 912 345 678');

    expect(result.digitCount).toBe(11);
    expect(result.normalizedValue).toBe('+84912345678');
    expect(result.isPlausible).toBe(true);
  });

  it('rejects misplaced plus signs and extension text instead of silently dropping them', () => {
    expect(assessPhoneNormalization('1+4155550102').isPlausible).toBe(false);
    expect(assessPhoneNormalization('+1 415 555 0102 ext 9').isPlausible).toBe(false);
  });

  it('rejects numbers exceeding the international digit limit', () => {
    const result = assessPhoneNormalization('+1234567890123456');

    expect(result.digitCount).toBe(16);
    expect(result.normalizedValue).toBeNull();
    expect(result.isPlausible).toBe(false);
  });
});
