/** What the local CLI's panel shows instead of "Sign in with GitHub" when there is no session. */
export function LocalSignInHint() {
  return (
    <p className="text-sm text-zinc-700">
      Open the panel with the link printed by <code className="font-mono">codeborito</code> in your
      terminal (each link works once). Run <code className="font-mono">codeborito</code> again for a
      new link.
    </p>
  );
}
