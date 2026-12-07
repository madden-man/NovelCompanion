import { ACCOUNTS, CLIENT_ID, SCOPES } from './spotify';

/**
 * A61 (MU-1): Authorization Code with PKCE, as FlowState signs in, with the
 * crypto pieces passed in so Node (main, the function), the browser (the
 * phone) and a test each give their own: `random` fills a byte array
 * (`crypto.getRandomValues`), `subtle` digests (`crypto.subtle`).
 */

export type FillRandom = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array;

/** What PKCE needs of `crypto.subtle`. */
export interface Digest {
  digest(algorithm: 'SHA-256', data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Base64url without padding, written out so no `btoa` or `Buffer` is needed. */
export function base64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += ALPHABET.charAt((n >> 18) & 63) + ALPHABET.charAt((n >> 12) & 63);
    if (b !== undefined) out += ALPHABET.charAt((n >> 6) & 63);
    if (c !== undefined) out += ALPHABET.charAt(n & 63);
  }
  return out;
}

/** A PKCE verifier: 64 random bytes, 86 characters. */
export function makeVerifier(random: FillRandom): string {
  return base64url(random(new Uint8Array(64)));
}

/** A random state for one sign-in. */
export function makeState(random: FillRandom): string {
  return base64url(random(new Uint8Array(16)));
}

/** The S256 challenge of a verifier (RFC 7636). */
export async function challengeFor(verifier: string, subtle: Digest): Promise<string> {
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** Spotify's sign-in page for this verifier, state and exact redirect, with the four scopes. */
export async function buildAuthUrl(opts: {
  verifier: string;
  state: string;
  redirect: string;
  subtle: Digest;
}): Promise<string> {
  const p = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: opts.redirect,
    scope: SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(opts.verifier, opts.subtle),
    state: opts.state,
  });
  return `${ACCOUNTS}/authorize?${p.toString()}`;
}
