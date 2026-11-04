// Tells the page it is running in the desktop app.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('desktopApp', { platform: process.platform });
