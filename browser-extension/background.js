const NATIVE_HOST_NAME = 'com.wintheme.studio.media_bridge';
let port = null;

function ensurePort() {
  if (port) return port;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
    port.onDisconnect.addListener(() => {
      port = null;
    });
  } catch {
    port = null;
  }
  return port;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'wintheme-media-update' || !message.payload) return;
  const nativePort = ensurePort();
  if (!nativePort) return;
  try {
    nativePort.postMessage(message.payload);
  } catch {
    port = null;
  }
});
