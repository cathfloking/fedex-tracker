const extensionId = 'opobojkhfdpahbmjefjpcmnfloabejgg';

export function captureTravelHistory(number) {
  return new Promise((resolve, reject) => {
    const runtime = globalThis.chrome?.runtime;
    if (!runtime?.sendMessage) {
      reject(new Error('Install the FedEx Tracker Browser Capture extension in Chrome or Edge, then reload this page.'));
      return;
    }
    const timeout = setTimeout(() => reject(new Error('Capture did not respond. Check the FedEx tab and reload the extension before trying again.')), 45000);
    runtime.sendMessage(extensionId, {action: 'capture', number}, response => {
      clearTimeout(timeout);
      if (runtime.lastError) {
        reject(new Error('The FedEx Tracker extension is unavailable. Check that it is installed and enabled.'));
      } else if (response?.error || !response?.text) {
        reject(new Error(response?.error || 'FedEx did not return a readable travel history.'));
      } else {
        resolve(response.text);
      }
    });
  });
}
