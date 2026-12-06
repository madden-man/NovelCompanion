import { webcrypto } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import {
  CLIENT_ID,
  NAMED_IDS,
  SCOPES,
  groupAlbums,
  parseDevices,
  parseMyPlaylists,
  parseNowPlaying,
  pickDevice,
  playBody,
  playlistIdOf,
  unchanged,
} from '../../src/shared/domain/music/spotify';
import type { Device, PlaylistItem } from '../../src/shared/domain/music/spotify';
import {
  base64url,
  buildAuthUrl,
  challengeFor,
  makeVerifier,
} from '../../src/shared/domain/music/pkce';
import * as lines from '../../src/shared/domain/music/lines';
import { pauseLine, refusalLine } from '../../src/shared/domain/music/lines';

/** A61: the pure parts of the music tie-in, ported from FlowState. */

const track = (
  uri: string,
  albumUri: string,
  widths: number[] = [640, 300, 64],
  type?: string,
): PlaylistItem => ({
  item: {
    ...(type ? { type } : {}),
    uri,
    album: {
      uri: albumUri,
      name: `Album ${albumUri}`,
      images: widths.map((w) => ({ url: `https://i/${albumUri}/${w}`, width: w })),
    },
    artists: [{ name: 'A' }, { name: 'B' }],
  },
});

describe('MU-3 the shelves group a playlist by album', () => {
  test('MU-3 albums come in first-song order with the 300px cover, the first song and its place; episodes and removed tracks are skipped', () => {
    const items: PlaylistItem[] = [
      track('t1', 'a1'),
      { item: null },
      track('t2', 'a2', [640, 280, 64]),
      track('t3', 'a1'),
      track('e1', 'a3', [300], 'episode'),
      { track: track('t4', 'a3', [640]).item },
    ];
    const albums = groupAlbums(items);
    expect(albums.map((a) => a.albumUri)).toEqual(['a1', 'a2', 'a3']);
    expect(albums[0]).toEqual({
      albumUri: 'a1',
      album: 'Album a1',
      artist: 'A, B',
      order: 0,
      firstTrackUri: 't1',
      firstTrackAt: 0,
      coverUrl: 'https://i/a1/300',
    });
    expect(albums[1]!.coverUrl).toBe('https://i/a2/280');
    expect(albums[1]!.firstTrackAt).toBe(2);
    // The old `track` key is read; the only image (640) is kept when none is 300 or less.
    expect(albums[2]).toMatchObject({ firstTrackUri: 't4', firstTrackAt: 5, order: 2 });
    expect(albums[2]!.coverUrl).toBe('https://i/a3/640');
  });
});

describe('MU-2 the playlists the account owns', () => {
  test('MU-2 another account is left out but keeps its place; a missing owner is kept; the count is under items or tracks; the image is the smallest at 60px or more', () => {
    const list = parseMyPlaylists(
      [
        {
          id: 'p1',
          name: 'master (ii)',
          uri: 'spotify:playlist:p1',
          snapshot_id: 's1',
          owner: { id: 'me' },
          items: { total: 6095 },
          images: [
            { url: 'big', width: 640 },
            { url: 'small', width: 60 },
            { url: 'tiny', width: 40 },
          ],
        },
        null,
        {
          id: 'p2',
          name: 'theirs',
          uri: 'spotify:playlist:p2',
          snapshot_id: 's2',
          owner: { id: 'someone' },
        },
        {
          id: 'p3',
          name: 'staging',
          uri: '',
          snapshot_id: 's3',
          tracks: { total: 12 },
          images: [{ url: 'one', width: null }],
        },
      ],
      'me',
    );
    expect(list).toEqual([
      {
        id: 'p1',
        name: 'master (ii)',
        uri: 'spotify:playlist:p1',
        order: 0,
        snapshotId: 's1',
        total: 6095,
        coverUrl: 'small',
      },
      {
        id: 'p3',
        name: 'staging',
        uri: 'spotify:playlist:p3',
        order: 2,
        snapshotId: 's3',
        total: 12,
        coverUrl: 'one',
      },
    ]);
  });

  test('MU-2 the four named playlists are FlowState ids', () => {
    expect(NAMED_IDS).toEqual([
      '0T6Gzc2hN81u3vGC5IJZ9a',
      '1QDPVDJSXB9bIrfRg0V36q',
      '7p9SkKTAcwlS8y5Gw8mv2w',
      '2oEMtafU1BLHsCFrgJ3S6L',
    ]);
  });

  test('MU-2 a playlist is read again only when its snapshot moved or its shelf is missing', () => {
    expect(unchanged('s1', 's1', true)).toBe(true);
    expect(unchanged('s1', 's2', true)).toBe(false);
    expect(unchanged('s1', 's1', false)).toBe(false);
    expect(unchanged('s1', undefined, true)).toBe(false);
    expect(unchanged('', '', true)).toBe(false);
  });
});

describe('MU-5 the play body and the device', () => {
  test('MU-5 the play body names the playlist and the first song by its uri, by its place, or neither', () => {
    expect(playBody('spotify:playlist:p', 'spotify:track:t')).toEqual({
      context_uri: 'spotify:playlist:p',
      offset: { uri: 'spotify:track:t' },
    });
    expect(playBody('spotify:playlist:p', 'spotify:track:t', 41)).toEqual({
      context_uri: 'spotify:playlist:p',
      offset: { position: 41 },
    });
    expect(playBody('spotify:album:a', '')).toEqual({ context_uri: 'spotify:album:a' });
  });

  const d = (over: Partial<Device>): Device => ({
    id: over.name ?? 'x',
    name: 'x',
    type: 'Computer',
    isActive: false,
    isRestricted: false,
    ...over,
  });

  test('MU-5 on the desk the Computer named like this Mac plays, else any Computer, else the active device', () => {
    const mac = d({ id: 'mac', name: "Tommy's MacBook Pro" });
    const other = d({ id: 'imac', name: 'Studio iMac', isActive: true });
    const speaker = d({ id: 'spk', name: 'Kitchen', type: 'Speaker', isActive: true });
    const locked = d({ id: 'lock', name: 'Tommys-MacBook-Pro', isRestricted: true });
    const desk = { kind: 'desk' as const, hostName: 'Tommys-MacBook-Pro.local' };
    expect(pickDevice([other, speaker, locked, mac], desk)?.id).toBe('mac');
    expect(pickDevice([speaker, other], desk)?.id).toBe('imac');
    expect(pickDevice([speaker], desk)?.id).toBe('spk');
    expect(pickDevice([d({ type: 'Speaker' })], desk)).toBeUndefined();
    expect(pickDevice([], desk)).toBeUndefined();
  });

  test('MU-5 on the phone the Smartphone plays, of those the one named an iPhone, of those the active one', () => {
    const phone = { kind: 'phone' as const };
    const android = d({ id: 'and', name: 'Pixel', type: 'Smartphone', isActive: true });
    const iphone = d({ id: 'ip', name: "Tommy's iPhone", type: 'Smartphone' });
    const iphone2 = d({ id: 'ip2', name: 'iPhone 15', type: 'Smartphone', isActive: true });
    const mac = d({ id: 'mac', name: 'Mac', isActive: true });
    expect(pickDevice([android, iphone, mac], phone)?.id).toBe('ip');
    expect(pickDevice([android, iphone, iphone2], phone)?.id).toBe('ip2');
    expect(pickDevice([android, mac], phone)?.id).toBe('and');
    expect(pickDevice([mac], phone)).toBeUndefined();
  });

  test('MU-5 devices and what is playing are read from Spotify answers', () => {
    expect(
      parseDevices({
        devices: [
          { id: 'a', name: 'Mac', type: 'Computer', is_active: true, is_restricted: false },
          { id: null, name: 'gone' },
        ],
      }),
    ).toEqual([{ id: 'a', name: 'Mac', type: 'Computer', isActive: true, isRestricted: false }]);
    expect(
      parseNowPlaying({
        is_playing: true,
        context: { uri: 'spotify:playlist:p1' },
        item: {
          album: { uri: 'spotify:album:a', name: 'Al', images: [{ url: 'u', width: 300 }] },
          artists: [{ name: 'X' }],
        },
      }),
    ).toEqual({
      albumUri: 'spotify:album:a',
      album: 'Al',
      artist: 'X',
      coverUrl: 'u',
      isPlaying: true,
      contextUri: 'spotify:playlist:p1',
    });
    expect(parseNowPlaying({ is_playing: false, item: null })).toBeNull();
    expect(playlistIdOf('spotify:playlist:p1')).toBe('p1');
    expect(playlistIdOf('spotify:album:a')).toBeNull();
  });
});

describe('MU-2 MU-5 the plain lines', () => {
  test('MU-2 the pause line from Retry-After: about a minute, minutes, hours', () => {
    expect(pauseLine(60)).toBe('Spotify asks for a pause, about a minute');
    expect(pauseLine(240)).toBe('Spotify asks for a pause, about 4 minutes');
    expect(pauseLine(7200)).toBe('Spotify asks for a pause, about 2 hours');
    expect(pauseLine(3)).toBe('Spotify asks for a pause, about a minute');
    expect(pauseLine()).toBe('Spotify asks for a pause, about a minute');
  });

  test('MU-5 a refusal names its status', () => {
    expect(refusalLine(403)).toBe('Spotify did not play it (403)');
    expect(refusalLine(502)).toBe('Spotify did not play it (502)');
  });

  test('MU-1 MU-5 the lines say FlowState words, and none holds an em dash', () => {
    expect(lines.DECLINED_LINE).toBe('Not connected: the sign-in was declined');
    expect(lines.REFUSED_LINE).toBe('Not connected: Spotify refused the sign-in');
    expect(lines.EXPIRED_LINE).toBe('Spotify ended the session: connect again');
    expect(lines.noReturnLine('http://127.0.0.1:8471/spotify')).toBe(
      "Spotify did not send you back: add http://127.0.0.1:8471/spotify to the app's redirect URIs",
    );
    expect(lines.NOT_PREMIUM_LINE).toBe('Playing from here needs Spotify Premium');
    expect(lines.NO_CONNECTION_LINE).toBe('No connection to Spotify');
    expect(lines.handOverLine('staging')).toBe('Spotify did not hand over staging');
    expect(lines.readingLine('master (ii)')).toBe('reading master (ii)');
    expect(lines.portInUseLine(8471)).toBe(
      'Port 8471 is in use; close what holds it and try again',
    );
    for (const value of Object.values(lines)) {
      const text =
        typeof value === 'function'
          ? String((value as (x: never) => string)('x' as never))
          : String(value);
      expect(text).not.toMatch(/\u2014|-{2}/);
    }
  });
});

describe('MU-1 PKCE', () => {
  test('MU-1 the challenge of the RFC 7636 appendix B verifier is its S256 value', async () => {
    expect(
      await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', webcrypto.subtle),
    ).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(base64url(Uint8Array.from([255, 239, 1]))).toBe('_-8B');
    expect(base64url(Uint8Array.from([0]))).toBe('AA');
  });

  test('MU-1 the verifier is 86 url-safe characters from 64 random bytes', () => {
    const v = makeVerifier((b) => b.fill(7));
    expect(v).toMatch(/^[A-Za-z0-9_-]{86}$/);
  });

  test('MU-1 the sign-in url holds the client id, the four scopes, S256 and the exact redirect', async () => {
    const url = new URL(
      await buildAuthUrl({
        verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
        state: 'st-1',
        redirect: 'http://127.0.0.1:8471/spotify',
        subtle: webcrypto.subtle,
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    const p = url.searchParams;
    expect(p.get('client_id')).toBe(CLIENT_ID);
    expect(CLIENT_ID).toBe('a4ee189148b042dc8bfda38b9aed4cd2');
    expect(p.get('response_type')).toBe('code');
    expect(p.get('redirect_uri')).toBe('http://127.0.0.1:8471/spotify');
    expect(p.get('scope')!.split(' ')).toEqual([
      'user-modify-playback-state',
      'user-read-playback-state',
      'user-read-currently-playing',
      'playlist-read-private',
    ]);
    expect(p.get('scope')!.split(' ')).toEqual([...SCOPES]);
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(p.get('state')).toBe('st-1');
  });
});
