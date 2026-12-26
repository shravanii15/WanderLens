"""Make the app's voice clips once, with Kokoro (open source, Apache 2.0). Not used by the server.

pip install kokoro-onnx soundfile into its own environment, put kokoro.onnx and voices.bin
(github.com/thewh1teagle/kokoro-onnx, release model-files-v1.0) in .cache/tts, then run this.
"""

from pathlib import Path

import soundfile
from kokoro_onnx import Kokoro

OUT = Path("src/wanderlens/static/voice")
CALLERS = {"af_heart": "en-us", "af_bella": "en-us", "am_michael": "en-us", "am_fenrir": "en-us"}
CALL = [
    "Hey! Finally. Where are you?",
    "Mm, okay. I'm like, two minutes away.",
    "No, don't wait there. Walk towards the main road, yeah?",
    "Wait, did you eat? Because I'm starving.",
    "Okay. Keep talking to me, I'm listening.",
    "If there's a shop open, just go in and wait for me.",
    "I think I can see the corner. Stay on the line.",
]
GUIDE = {
    "welcome": "Welcome to Wander Lens. Let's look around.",
    "home": "Home saved. I'll get you back any time.",
    "walk": "Let's go. I'll tell you when to turn.",
    "pick": "Ooh, how about this one?",
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    kokoro = Kokoro(".cache/tts/kokoro.onnx", ".cache/tts/voices.bin")

    def clip(name: str, text: str, voice: str, lang: str) -> None:
        samples, rate = kokoro.create(text, voice=voice, speed=1.0, lang=lang)
        soundfile.write(OUT / f"{name}.mp3", samples, rate)

    for voice, lang in CALLERS.items():
        for number, line in enumerate(CALL):
            clip(f"{voice}-{number}", line, voice, lang)
    for name, text in GUIDE.items():
        clip(name, text, "af_heart", "en-us")


if __name__ == "__main__":
    main()
