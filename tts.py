# !pip install omnivoice
from omnivoice import OmniVoice
import soundfile as sf
import torch
from IPython.display import Audio, display
from omnivoice import VoiceClonePrompt
import time
import secrets
import base64


input_file = "read.txt"
voice_ref = "voice.pt"


def ulid():
    timestamp = int(time.time() * 1000).to_bytes(6, "big")
    random_part = secrets.token_bytes(10)
    data = timestamp + random_part
    return base64.b32encode(data).decode().rstrip("=")

model = OmniVoice.from_pretrained(
    "k2-fsa/OmniVoice",
    device_map="cuda:0",
    dtype=torch.float16,
    load_asr=True,
)

text = open(input_file, "r", encoding="utf-8").read()

prompt = VoiceClonePrompt.load(voice_ref)
audio = model.generate(text=text, voice_clone_prompt=prompt, instruct="male, low pitch")
sf.write("read.wav", audio[0], 24000)