import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildAuthUrl, makeState, makeVerifier } from '../../shared/domain/music/pkce';
import type { Digest, FillRandom } from '../../shared/domain/music/pkce';
import { loopbackRedirect } from '../../shared/domain/music/spotify';
import type { Tokens } from '../../shared/domain/music/spotify';
import {
  BUSY_LINE,
  NOT_CONNECTED_LINE,
  NO_BROWSER_LINE,
  NO_SIGN_IN_LINE,
  PAGE_CONNECTED,
  PAGE_DECLINED,
  PAGE_REFUSED,
  portInUseLine,
} from '../../shared/domain/music/lines';
import type { EventName, EventPayload } from '../../shared/ipc';
import { ApiError, TokenError } from './spotify';
import type { Spotify } from './spotify';
import type { MusicStore } from './store';

/**
 * A61 (MU-1): the account and the sign-in. `withTokens` keeps the access
 * token fresh as FlowState's does, with the one change two sides need: a
 * refresh refused with `invalid_grant` reads the account again and uses
 * tokens the other side stored since (D2). The Mac signs in through a
 * loopback return on 127.0.0.1 (D3); the phone's return is `finishSignIn`
 * without the server.
 */

export type Broadcast = <E extends EventName>(event: E, payload: EventPayload<E>) => void;

/** No account (FlowState's words). */
export class NotConnected extends Error {
  override name = 'NotConnected';
  constructor() {
    super(NOT_CONNECTED_LINE);
  }
}

export interface TokenContext {
  store: MusicStore;
  spotify: Spotify;
  broadcast: Broadcast;
}

/**
 * Run one Web API call with fresh tokens: refreshed before they run out, and
 * once more on a 401. A spent refresh token (invalid_grant) reads the
 * account again: newer tokens stored by the other side are used; with none,
 * the account goes and `music.changed` says `expired`.
 */
export async function withTokens<T>(
  ctx: TokenContext,
  call: (t: Tokens) => Promise<T>,
): Promise<T> {
  const acct = await ctx.store.account();
  if (!acct) throw new NotConnected();
  // Kept only while the account is there: a Disconnect made meanwhile on the other side stands.
  const save = (next: Tokens) => ctx.store.saveTokens(next);
  let tried = acct.tokens;
  try {
    let t = await ctx.spotify.fresh(acct.tokens, save);
    try {
      return await call(t);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) throw e;
      tried = t;
      t = await ctx.spotify.fresh(t, save, true);
      return await call(t);
    }
  } catch (e) {
    if (!(e instanceof TokenError && e.code === 'invalid_grant')) throw e;
    const again = await ctx.store.account();
    if (again && again.tokens.refreshToken !== tried.refreshToken) {
      return await call(await ctx.spotify.fresh(again.tokens, save));
    }
    await ctx.store.saveAccount(null);
    ctx.broadcast('music.changed', { connected: false, name: null, outcome: 'expired' });
    throw e;
  }
}

export interface SignInContext {
  store: MusicStore;
  spotify: Spotify;
  broadcast: Broadcast;
  now: () => number;
}

export type SignInOutcome = 'connected' | 'declined' | 'refused';

/**
 * A sign-in's return, on either side: a state that is not the one sent is
 * refused before anything else; an empty code is declined; a code Spotify
 * will not trade is refused. Connected, the account (its id and name from
 * `/me`) is kept for both sides. `music.changed` tells every view.
 */
export async function finishSignIn(
  ret: { code: string; state: string; expectedState: string; verifier: string; redirect: string },
  ctx: SignInContext,
): Promise<{ outcome: SignInOutcome; name: string | null }> {
  let outcome: SignInOutcome;
  let name: string | null = null;
  if (!ret.expectedState || ret.state !== ret.expectedState) outcome = 'refused';
  else if (!ret.code) outcome = 'declined';
  else {
    try {
      const tokens = await ctx.spotify.exchangeCode(ret.code, ret.verifier, ret.redirect);
      const me = await ctx.spotify.account(tokens).catch(() => null);
      name = me?.name ?? '';
      await ctx.store.saveAccount({ id: me?.id ?? '', name, tokens, connectedAt: ctx.now() });
      outcome = 'connected';
    } catch {
      outcome = 'refused';
    }
  }
  if (outcome === 'connected') {
    ctx.broadcast('music.changed', { connected: true, name, outcome });
  } else {
    const kept = await ctx.store.account().catch(() => null);
    ctx.broadcast('music.changed', { connected: !!kept, name: kept?.name ?? null, outcome });
  }
  return { outcome, name };
}

/**
 * A61 (MU-10), tests only: the loopback's address and state while a sign-in
 * waits, and every link the music opened in place of the browser, on
 * `globalThis` in main so an end-to-end test can play Spotify's part.
 */
export const MUSIC_SEAM = '__ncMusicSeam';
export interface MusicSeam {
  /** The loopback return address (`http://127.0.0.1:<port>/spotify`) while a sign-in waits. */
  url: string | null;
  state: string | null;
  port: number | null;
  /** Every link opened instead of the browser: Spotify's sign-in page, `spotify:playlist:<id>`. */
  opened: string[];
}

/** Five minutes with no return ends the sign-in (MU-1). */
export const LOOPBACK_WAIT_MS = 5 * 60_000;

export interface LoopbackDeps extends SignInContext {
  port: number;
  openExternal: ((url: string) => Promise<void>) | null;
  subtle: Digest;
  random: FillRandom;
  waitMs?: number;
  /** Under test: where the address and state are shown. */
  seam?: MusicSeam | null;
}

let waiting: { stop(): void; redirect: string } | null = null;

/** The address a sign-in waits on now, or null. */
export const loopbackWaiting = (): string | null => waiting?.redirect ?? null;

/** End a waiting sign-in at once (a test resets, the app quits). */
export function stopLoopback(): void {
  waiting?.stop();
}

const escape = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** The small page the browser shows: plain words, no script, no remote asset. */
export function returnPage(words: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Novel Companion</title>
</head>
<body>
<p>${escape(words)}</p>
</body>
</html>
`;
}

const listen = (server: Server, port: number) =>
  new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

/**
 * The Mac's sign-in (D3): a small server on 127.0.0.1 takes the one
 * `GET /spotify` return, trades the code, answers a plain page and closes.
 * A second Connect while one waits, a port in use or no browser answers
 * `ok: false` with one plain line; five minutes with no return closes and
 * `music.changed` says `no-return`.
 */
export async function startLoopbackConnect(
  deps: LoopbackDeps,
): Promise<{ ok: boolean; message: string | null }> {
  if (waiting) return { ok: false, message: BUSY_LINE };
  if (!deps.openExternal) return { ok: false, message: NO_BROWSER_LINE };
  const verifier = makeVerifier(deps.random);
  const state = makeState(deps.random);
  let handled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    answer(req, res).catch(() => {
      // Nothing escapes the server: an answer that failed half way ends the page and the sign-in.
      if (!res.writableEnded) res.end();
      stop();
    });
  });
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (waiting?.stop === stop) waiting = null;
    if (deps.seam) Object.assign(deps.seam, { url: null, state: null, port: null });
    server.close();
    server.closeAllConnections();
  };
  waiting = { stop, redirect: loopbackRedirect(deps.port) };

  async function answer(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status: number, words: string) => {
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'",
        'Cache-Control': 'no-store',
        Connection: 'close',
      });
      res.end(returnPage(words));
    };
    if (req.method !== 'GET' || url.pathname !== '/spotify' || handled) {
      send(404, 'Not found.');
      return;
    }
    handled = true;
    if (timer) clearTimeout(timer);
    timer = null;
    let outcome: SignInOutcome = 'refused';
    try {
      const code = url.searchParams.get('error') ? '' : (url.searchParams.get('code') ?? '');
      ({ outcome } = await finishSignIn(
        {
          code,
          state: url.searchParams.get('state') ?? '',
          expectedState: state,
          verifier,
          redirect,
        },
        deps,
      ));
    } finally {
      send(
        200,
        outcome === 'connected'
          ? PAGE_CONNECTED
          : outcome === 'declined'
            ? PAGE_DECLINED
            : PAGE_REFUSED,
      );
      res.once('finish', stop);
    }
  }

  try {
    await listen(server, deps.port);
  } catch (e) {
    stop();
    const inUse = (e as NodeJS.ErrnoException)?.code === 'EADDRINUSE';
    return { ok: false, message: inUse ? portInUseLine(deps.port) : NO_SIGN_IN_LINE };
  }
  const port = (server.address() as AddressInfo).port;
  const redirect = loopbackRedirect(port);
  if (waiting) waiting.redirect = redirect;
  let authorize: string;
  try {
    authorize = await buildAuthUrl({ verifier, state, redirect, subtle: deps.subtle });
  } catch {
    stop();
    return { ok: false, message: NO_SIGN_IN_LINE };
  }
  if (deps.seam) Object.assign(deps.seam, { url: redirect, state, port });
  // Armed before the browser opens, and never once the return has landed: a return that comes
  // back before `openExternal` resolves must not be followed by a no-return five minutes later.
  if (!handled) {
    timer = setTimeout(() => {
      stop();
      void deps.store
        .account()
        .catch(() => null)
        .then((kept) =>
          deps.broadcast('music.changed', {
            connected: !!kept,
            name: kept?.name ?? null,
            outcome: 'no-return',
          }),
        );
    }, deps.waitMs ?? LOOPBACK_WAIT_MS);
    timer.unref?.();
  }
  try {
    await deps.openExternal(authorize);
  } catch {
    if (!handled) {
      stop();
      return { ok: false, message: NO_SIGN_IN_LINE };
    }
  }
  return { ok: true, message: null };
}
