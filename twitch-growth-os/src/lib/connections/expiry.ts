/**
 * Plain-language wording for a stored token's expiry.
 * Returns null when the credential has no expiry recorded, so the UI stays quiet
 * instead of guessing.
 */
export function describeExpiry(expiresAt?: number): { text: string; expired: boolean } | null {
  if (!expiresAt) return null;

  const remaining = expiresAt - Date.now();
  if (remaining <= 0) return { text: 'expired — reconnect to keep using it', expired: true };

  const minutes = Math.round(remaining / 60_000);
  if (minutes < 60) return { text: `expires in ${minutes} min`, expired: false };

  const hours = Math.round(minutes / 60);
  if (hours < 48) return { text: `expires in ${hours} h`, expired: false };

  return { text: `expires in ${Math.round(hours / 24)} days`, expired: false };
}
