// Desktop shell: serves the site locally and hands it the system's audio with no prompt.
const { app, BrowserWindow, desktopCapturer, dialog, session } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

// Spotify only redirects to addresses registered on its app, so the port is fixed.
const PORT = 8123;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const ALLOWED_FILES = /^\/(index\.html|style\.css|js\/[\w-]+\.js|assets\/fonts\/[\w-]+\.woff2)$/;

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, ORIGIN);
      const file = url.pathname === '/' ? '/index.html' : url.pathname;
      if (!ALLOWED_FILES.test(file)) {
        response.writeHead(404).end();
        return;
      }
      fs.readFile(path.join(ROOT, file), (error, data) => {
        if (error) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] }).end(data);
      });
    });
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', resolve);
  });
}

function isAllowedNavigation(target) {
  const { origin, hostname } = new URL(target);
  return origin === ORIGIN || hostname === 'spotify.com' || hostname.endsWith('.spotify.com');
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: 'Ferro',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      // The visuals should keep moving behind other windows.
      backgroundThrottling: false,
    },
  });
  window.maximize();
  window.webContents.on('will-navigate', (event, target) => {
    if (!isAllowedNavigation(target)) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Spotify's pages have no way back into the app, for example when a login fails.
  window.webContents.on('before-input-event', (event, input) => {
    const onSpotify = !window.webContents.getURL().startsWith(ORIGIN);
    if (onSpotify && input.type === 'keyDown' && input.key === 'Escape') window.loadURL(`${ORIGIN}/`);
  });
  window.loadURL(`${ORIGIN}/`);
  return window;
}

// The page starts listening without a click.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.whenReady().then(async () => {
  // Answers the page's capture request directly, so no share picker appears.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const [screen] = await desktopCapturer.getSources({ types: ['screen'] });
    callback({ video: screen, audio: 'loopback' });
  });

  try {
    await startServer();
  } catch (error) {
    dialog.showErrorBox('Ferro', `Port ${PORT} is in use, so the app could not start. Close whatever is using it and try again.`);
    app.quit();
    return;
  }
  createWindow();
});

app.on('window-all-closed', () => app.quit());
