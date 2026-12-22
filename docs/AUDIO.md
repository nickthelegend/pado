# Pado audio

Pado contributors dedicate the original synthesized audio in this game to the public domain under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). This dedication covers the notes and sound effects produced by the game. Code retains the project licence.

The menu arpeggio and downhill score are original Web Audio sequences. Wind, carving, dirt, gear chatter, landings, gate and fill cues, impact, water and the throttle-controlled motor use filtered deterministic noise, oscillator envelopes and modulation in `src/audio.ts`. No sampled recordings, streamed music or generation services are used.

## Recording and checking v17

Run `node tools/v17/audio.mjs` against the local game server (see the origin at the top of the script). It renders isolated cues through the production graph at 48 kHz, then measures the master during touch interactions in Chromium and WebKit. The phone profiles emulate a Pixel 7 and an iPhone 15. Both unlocked on the first tap. No physical phone was tested.

[Per-cue RMS](../qa/v17/audio.json) · [controls and browser errors](../qa/v17/controls.json) · [ride recording](../qa/v17/ride-audio.wav) · [waveform](../qa/v17/waveform.png)

The proof is seconds 20–40 of take 10's Web Audio capture with no gain adjustment. FFmpeg EBU R128 measured −16.1 LUFS integrated and −5.4 dBTP. The first 30 seconds of riding in takes 9 (Moto) and 10 (Avalanche) each measured −16.0 LUFS. Takes 1–7 predate the final master and throttle trim.

The submission film uses offline narration from Kokoro TTS, Apache-2.0 (`af_heart`, speed 1.05). The game itself uses no speech model. See the [voice script and timing](../qa/v17/VOICE.md).

Reproduce the [capture measurements](../qa/v17/loudness.json), exactly 960,000 stereo proof frames and peak waveform with `PYTHONDONTWRITEBYTECODE=1 python3 tools/v17/loudness.py`. The take 8 menu and report measure −22.2 and −22.1 LUFS. The Race podium now schedules the same report score after the world loop ends and retains its mute and volume controls.

## v17b narration

Voice credit — Kokoro TTS, Apache-2.0. The [eleven paragraphs](../qa/v17/VOICE.md) use the local `af_heart` voice at 1.05× in `kokoro-onnx` 0.4.7. The model files stay outside the repository. The [mix measurements](../qa/v17/voice/mix.json) cover the stereo narration before mastering and the 12 dB reduction in game audio during speech. The floating-point mix keeps headroom for peaks above 0 dBFS until the oversampled output limiter. See the [decoded file levels](../qa/v17/media.json) for the delivered true peaks.

## v18 narration and game sound

The [v18 film](../qa/v18/FILM.md) uses [Resemble AI Chatterbox Turbo](https://huggingface.co/ResembleAI/chatterbox-turbo) under the MIT licence. The local installation used chatterbox-tts 0.1.7 with PyTorch 2.6.0 and MPS. The default voice used the model's built-in conditioning. No speaker sample was provided.

[Voice production](../tools/v18/voice.py) generated two takes per line. [Whisper transcripts](../qa/v18/voice/transcripts.json) retain the uncorrected readings of all 44 takes. The [timing sheet](../qa/v18/voice/timing.json) identifies the 22 selected takes, including the opening four at 1.17× speed. Model weights remain outside the project.

[The mix](../tools/v18/mix.py) synchronizes each ride's Web Audio recording to its input log. Race audio and the looping menu score come from the corresponding v17 captures. The mixer reduces the game by 12 dB during speech and limits peaks at four times the final sample rate. See the [stem measurements](../qa/v18/voice/mix.json) and [decoded exports](../qa/v18/media.json).

The 72-second launch cut reuses [14 of those takes](../qa/v18/voice/launch.json). Its [original synth score](../tools/v18/score.py) runs at 120 BPM. The score and transition sounds are generated from oscillators and seeded noise. The two-camera race uses the lead recording for sound. The final six seconds of racing use the same heat clock from a finishing rider's viewpoint.
