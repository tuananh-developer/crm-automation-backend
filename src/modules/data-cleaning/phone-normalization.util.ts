export interface PhoneNormalizationAssessment {
  digitCount: number;
  normalizedValue: string | null;
  isPlausible: boolean;
  reason: string;
}

/**
 * Checks whether a phone value has a plausible length/format before allowing
 * a formatting-only normalization. This deliberately does not claim that a
 * number is assigned or reachable; full validation requires a country/region.
 */
export function assessPhoneNormalization(
  rawValue: string,
): PhoneNormalizationAssessment {
  const value = rawValue.trim();
  const digitsOnly = value.replace(/\D/g, '');
  const digitCount = digitsOnly.length;
  const plusCount = (value.match(/\+/g) ?? []).length;
  const startsWithPlus = value.startsWith('+');
  const plusPlacementIsValid =
    plusCount === 0 || (plusCount === 1 && startsWithPlus);
  const containsUnsupportedCharacters = /[^0-9+\s().-]/.test(value);
  const isNanpNumber = startsWithPlus && digitsOnly.startsWith('1');
  const lengthIsPlausible = isNanpNumber
    ? digitCount === 11
    : digitCount >= (startsWithPlus ? 8 : 7) && digitCount <= 15;

  const normalizedValue = `${startsWithPlus ? '+' : ''}${digitsOnly}`;
  const isPlausible =
    digitCount > 0 &&
    plusPlacementIsValid &&
    !containsUnsupportedCharacters &&
    lengthIsPlausible;

  let reason = 'Phone formatting can be normalized without changing its digits.';
  if (!plusPlacementIsValid) {
    reason = 'Phone number contains a misplaced or repeated plus sign.';
  } else if (containsUnsupportedCharacters) {
    reason = 'Phone number contains unsupported characters or an extension; verify it manually.';
  } else if (isNanpNumber && digitCount !== 11) {
    reason = `A +1 North American number must contain exactly 11 digits including country code; this value contains ${digitCount}.`;
  } else if (digitCount === 0) {
    reason = 'Phone number does not contain any digits.';
  } else if (digitCount > 15) {
    reason = `Phone number contains ${digitCount} digits, exceeding the 15-digit international limit.`;
  } else if (digitCount < (startsWithPlus ? 8 : 7)) {
    reason = `Phone number contains only ${digitCount} digits, below the minimum length for its format.`;
  }

  return {
    digitCount,
    normalizedValue: isPlausible ? normalizedValue : null,
    isPlausible,
    reason,
  };
}
