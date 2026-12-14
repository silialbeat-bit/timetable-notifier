import json
import secrets
import time
from urllib.request import Request, urlopen
from urllib.parse import urlencode
from urllib.error import HTTPError

class Telegram:
    def __init__(self, token):
        self.base = "https://api.telegram.org/bot" + token + "/"

    def call(self, method, **fields):
        req = Request(self.base + method, urlencode(fields).encode())
        try:
            with urlopen(req, timeout=35) as response:
                return json.load(response)["result"]
        except HTTPError as exc:
            raise RuntimeError(f"Telegram, ошибка {exc.code}") from None

    def photo(self, chat, caption, filename, data):
        boundary = secrets.token_hex(16)
        body = bytearray()
        for field, value in (("chat_id", str(chat)), ("caption", caption), ("photo", data)):
            header = f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"'
            if field == "photo":
                header += f'; filename="{filename}"\r\nContent-Type: image/png'
            body.extend((header + "\r\n\r\n").encode())
            body.extend(value if isinstance(value, bytes) else value.encode())
            body.extend(b"\r\n")
        body.extend(f"--{boundary}--\r\n".encode())
        req = Request(self.base + "sendPhoto", bytes(body),
                      {"Content-Type": "multipart/form-data; boundary=" + boundary})
        with urlopen(req, timeout=100) as response:
            if not json.load(response)["ok"]:
                raise RuntimeError("Telegram не принял файл")
