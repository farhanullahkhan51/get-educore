/** Browser-safe check for bank / wallet transaction references. */
export function paymentReferenceError(raw: string): string | null {
  const ref = raw.trim();
  if (ref.length < 6 || ref.length > 40) return "Reference must be 6–40 characters.";
  if (!/^[A-Za-z0-9][A-Za-z0-9\-/ ]*$/.test(ref)) return "Use only letters, numbers, dashes or slashes.";
  const digits = (ref.match(/\d/g) ?? []).length;
  if (digits < 4) return "Enter the transaction ID from your bank or wallet receipt (it contains numbers).";
  const compact = ref.replace(/[\s\-/]/g, "");
  if (/^(.)\1+$/.test(compact)) return "This does not look like a real transaction reference.";
  if (/^(0123456789|1234567890|123456|1234567|12345678)/.test(compact) && compact.length <= 10)
    return "This does not look like a real transaction reference.";
  return null;
}
