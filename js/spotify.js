// Spotify login (PKCE, no secret) and the currently playing track.
import { SPOTIFY_CLIENT_ID } from './config.js';

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const NOW_PLAYING_URL = 'https://api.spotify.com/v1/me/player/currently-playing';
const SCOPE = 'user-read-currently-playing';
const STORE_KEY = 'spotify-token';
const VERIFIER_KEY = 'spotify-verifier';

const redirectUri = () => location.origin + location.pathname;

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private windows can block storage, the login then lasts for this page only.
  }
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class Spotify {
  constructor() {
    const stored = read(STORE_KEY);
    this.token = stored ? JSON.parse(stored) : null;
  }

  get isConfigured() {
    return SPOTIFY_CLIENT_ID !== '';
  }

  get isConnected() {
    return this.token !== null;
  }

  async login() {
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    write(VERIFIER_KEY, verifier);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const params = new URLSearchParams({
      client_id: SPOTIFY_CLIENT_ID,
      response_type: 'code',
      redirect_uri: redirectUri(),
      scope: SCOPE,
      code_challenge_method: 'S256',
      code_challenge: base64Url(new Uint8Array(digest)),
    });
    location.assign(`${AUTH_URL}?${params}`);
  }

  // Finishes the login when Spotify redirects back with a code.
  async handleRedirect() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    const failed = params.get('error');
    if (code || failed) history.replaceState(null, '', location.pathname);
    if (failed) throw new Error(`Spotify login was not completed (${failed})`);
    if (!code) return false;
    await this.requestToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      code_verifier: read(VERIFIER_KEY) ?? '',
    });
    write(VERIFIER_KEY, null);
    return true;
  }

  async requestToken(fields) {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...fields }),
    });
    if (!response.ok) throw new Error(`Spotify login failed (${response.status})`);
    const data = await response.json();
    this.token = {
      access: data.access_token,
      refresh: data.refresh_token ?? this.token?.refresh,
      expires: Date.now() + data.expires_in * 1000,
    };
    write(STORE_KEY, JSON.stringify(this.token));
  }

  disconnect() {
    this.token = null;
    write(STORE_KEY, null);
  }

  async nowPlaying() {
    if (!this.token) return null;
    if (Date.now() > this.token.expires - 30000) {
      await this.requestToken({ grant_type: 'refresh_token', refresh_token: this.token.refresh });
    }
    const response = await fetch(NOW_PLAYING_URL, {
      headers: { Authorization: `Bearer ${this.token.access}` },
    });
    if (response.status === 204) return null;
    if (response.status === 401) {
      this.disconnect();
      throw new Error('Spotify login expired');
    }
    if (response.status === 403) {
      throw new Error('Spotify refused this account. It may need adding to the app in the Spotify dashboard');
    }
    if (!response.ok) throw new Error(`Spotify returned ${response.status}`);
    const data = await response.json();
    if (!data.item || data.currently_playing_type !== 'track') return null;
    return {
      id: data.item.id,
      title: data.item.name,
      artist: data.item.artists.map((artist) => artist.name).join(', '),
      firstArtist: data.item.artists[0]?.name ?? '',
      album: data.item.album.name,
      art: data.item.album.images.at(-1)?.url ?? null,
      duration: data.item.duration_ms / 1000,
      position: data.progress_ms / 1000,
      playing: data.is_playing,
      fetchedAt: performance.now(),
    };
  }
}
