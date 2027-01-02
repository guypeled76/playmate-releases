
export function audio_toggle(audio) { if (audio.paused) audio.play().catch(() => {}); else audio.pause(); }
export function audio_seek(audio, seconds) { audio.currentTime = seconds; }
export function audio_time(audio) { return audio.currentTime; }
