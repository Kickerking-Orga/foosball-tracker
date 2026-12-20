/**
 * Beeps, vibration and spoken words for the trainers. Browsers only allow sound after a user
 * gesture, so `enable` has to be called from a click.
 */
export class Sound {
  private audio: AudioContext | null = null;

  enable(): void {
    this.audio ??= new AudioContext();
    void this.audio.resume();
    // Unlocks speech on iOS, which also needs a gesture.
    if ('speechSynthesis' in window) {
      speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    }
  }

  dispose(): void {
    void this.audio?.close();
    this.audio = null;
  }

  beep(frequency = 1320, seconds = 0.12): void {
    navigator.vibrate?.(40);
    const audio = this.audio;
    if (!audio) {
      return;
    }
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.25, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + seconds);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + seconds + 0.01);
  }

  say(text: string): void {
    if (!('speechSynthesis' in window)) {
      return;
    }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'de-DE';
    utterance.rate = 1.2;
    speechSynthesis.speak(utterance);
  }
}

/** Short beep the moment a straight gap opens in front of the ball, as a timing aid. */
export class GapSignal {
  private open = false;
  private lastBeep = -Infinity;

  constructor(private readonly sound: Sound) {
  }

  /** @param time stream time in seconds */
  update(open: boolean, time: number): void {
    if (open && !this.open && time - this.lastBeep > GAP_SIGNAL_COOLDOWN) {
      this.sound.beep();
      this.lastBeep = time;
    }
    this.open = open;
  }
}

/** A gap flickering open and shut beeps at most this often (s). */
const GAP_SIGNAL_COOLDOWN = 0.4;
