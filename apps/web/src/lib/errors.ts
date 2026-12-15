/** Next attaches a `digest` to server errors so they can be matched with server logs. */
export function errorDigest(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'digest' in error) {
    return typeof error.digest === 'string' ? error.digest : undefined;
  }
  return undefined;
}
