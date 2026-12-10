const extensionId = 'opobojkhfdpahbmjefjpcmnfloabejgg';

export function captureTravelHistory(number) {
  return new Promise((resolve, reject) => {
    const runtime = globalThis.chrome?.runtime;
    if (!runtime?.sendMessage) {
      reject(new Error('Install the FedEx Tracker Browser Capture extension in Chrome or Edge, then reload this page.'));
      return;
    }
    const timeout = setTimeout(() => reject(new Error('Capture did not respond. Check the FedEx tab and reload the extension before trying again.')), 45000);
    runtime.sendMessage(extensionId, {action: 'capture-background', number}, response => {
      clearTimeout(timeout);
      if (runtime.lastError) {
        reject(new Error('Update to FedEx Tracker Browser Capture v0.2.3 or later, confirm it is enabled, then reload the tracker.'));
      } else if (response?.error || (!response?.text && response?.notFound !== true)) {
        reject(new Error(response?.error || 'Update to FedEx Tracker Browser Capture v0.2.3 or later.'));
      } else {
        resolve(response);
      }
    });
  });
}
