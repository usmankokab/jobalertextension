let currentPlayback;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "PLAY_JOB_ALERT_SOUND") return;

  if (!currentPlayback) {
    currentPlayback = playAlertTone().finally(() => {
      currentPlayback = null;
    });
  }

  currentPlayback
    .then(() => sendResponse({ ok: true }))
    .catch((error) => {
      console.error("Could not play the job alert sound:", error);
      sendResponse({ ok: false, error: error.message });
    });
  return true;
});

async function playAlertTone() {
  const context = new AudioContext();
  try {
    await context.resume();
    const volume = context.createGain();
    volume.gain.value = 0.12;
    volume.connect(context.destination);

    for (const startOffset of [0, 0.38, 0.76]) {
      const start = context.currentTime + startOffset;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 880;
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(1, start + 0.025);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
      oscillator.connect(envelope);
      envelope.connect(volume);
      oscillator.start(start);
      oscillator.stop(start + 0.21);
    }

    await new Promise((resolve) => setTimeout(resolve, 1200));
  } finally {
    await context.close();
  }
}
