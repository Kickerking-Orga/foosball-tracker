import { signal } from '@angular/core';
import { ZONE_LABELS, type Zone } from '../vision/scouting';

/** Never fall back to a voice that might send text to a speech service. */
export function localGermanVoice(): SpeechSynthesisVoice | null {
  try {
    if (typeof SpeechSynthesisUtterance === 'undefined') return null;
    return (
      globalThis.speechSynthesis
        ?.getVoices()
        .find((v) => v.localService && /^de(?:[-_]|$)/i.test(v.lang)) ?? null
    );
  } catch {
    return null;
  }
}

export class TargetVoice {
  readonly failed = signal(false);
  private current?: SpeechSynthesisUtterance;

  constructor(private readonly voice: SpeechSynthesisVoice) {}

  say(target: Zone) {
    this.stop();
    this.failed.set(false);
    try {
      const call = new SpeechSynthesisUtterance(ZONE_LABELS[target]);
      call.voice = this.voice;
      call.lang = this.voice.lang;
      call.onerror = () => {
        if (this.current !== call) return;
        this.current = undefined;
        this.failed.set(true);
      };
      call.onend = () => {
        if (this.current === call) this.current = undefined;
      };
      this.current = call;
      speechSynthesis.speak(call);
    } catch {
      this.current = undefined;
      this.failed.set(true);
    }
  }

  stop() {
    if (!this.current) return;
    this.current = undefined;
    try {
      speechSynthesis.cancel();
    } catch {
      // Stopping the audio must never interrupt saving the recording.
      this.failed.set(true);
    }
  }
}
