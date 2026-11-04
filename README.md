# Ferro

A Windows music visualizer. It listens to whatever your PC is playing and turns it into eight different worlds: a white magnetic liquid, swirling ink, threads of light, a kaleidoscope, northern lights, a spiral galaxy, a warp tunnel and a neon landscape. It reacts to beats with strong motion and color changes, so take care if you are sensitive to flashing images.

## Get it

Run `Ferro 1.0.0.exe`, or build it yourself:

```bash
npm install
npm run package
```

The app is unsigned, so Windows may warn you the first time: choose **More info**, then **Run anyway**. It needs an internet connection only for Spotify and lyrics.

## Listening

The welcome screen is a swipe, with a mouse or a finger. The left and right arrow keys work too.

- **Swipe left for Spotify:** log in once to add the song title, artist, album art and lyrics. The app then listens to whatever your PC plays, with no prompt. The Spotify app needs `http://127.0.0.1:8123/` registered as a redirect URI.
- **Swipe right to import a song:** pick an audio file, or drop one anywhere at any time.

## Controls

There is no panel, the screen is the control.

| Gesture | Effect |
|---|---|
| Move the pointer | The liquid leans toward it |
| Press and hold | Pulls the liquid to the pointer, with a splash on release |
| Drag sideways, or left and right arrows | Recolors everything |
| Scroll, drag up and down, or up and down arrows | Changes form |
| Double-click or `F` | Fullscreen |
| `Space` | Pause a file |
| `+` and `-` | Sensitivity |
| `Esc` | Closes the options, or goes back to the welcome screen |
| Drop icon, top right | Colors: Dynamic follows the notes, Mixed uses every color at once, or pick a preset |
| Glass icon, top right | Style, lyrics and song details on or off, lyrics font, style and size, fullscreen, and Home, which stops everything |

## Run it from source

```bash
npm install
npm start
```

## How it works

- `js/audio.js` builds a log-scaled spectrum with automatic gain, detects kick, snare and hat onsets from spectral flux, tracks the dominant pitch for color, and compares short and long loudness to spot choruses and drops.
- `js/shaders.js` holds the GLSL: a raymarched ferrofluid, domain-warped ink and waveform strings.
- `js/visuals.js` is the WebGL2 renderer, with a feedback buffer for trails and resolution that adapts to the GPU.
- `js/main.js` handles gestures and the render loop.
- `js/spotify.js` handles the PKCE login and current track, and `js/lyrics.js` fetches synced lyrics from [LRCLIB](https://lrclib.net).
