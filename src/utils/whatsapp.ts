/**
 * Formats a phone number into digits suitable for wa.me links.
 * - Strips all non-digit characters.
 * - Converts 11-digit Indian numbers starting with '0' to '91...'.
 * - Prepends '91' to 10-digit numbers.
 * - Returns '' if fewer than 10 digits exist.
 */
export function formatWaDigits(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits || digits.length < 10) return '';
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

/**
 * Builds a direct WhatsApp URL targeting a specific phone number when provided,
 * falling back to the generic wa.me share picker if no valid phone exists.
 */
export function buildWhatsappUrl(rawPhone?: string | null, message?: string): string {
  const digits = formatWaDigits(rawPhone);
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  if (!message) return base;
  return `${base}?text=${encodeURIComponent(message)}`;
}
