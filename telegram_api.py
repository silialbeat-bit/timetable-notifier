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

    def album(self, chat, caption, photos):
        if not 1<=len(photos)<=10:
            raise ValueError("Invalid album size")
        boundary=secrets.token_hex(16)
        body=bytearray()
        def field(name,value):
            header=f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"'
            if isinstance(value,bytes):
                header+=f'; filename="{name}.png"\r\nContent-Type: image/png'
            body.extend((header+"\r\n\r\n").encode())
            body.extend(value if isinstance(value,bytes) else str(value).encode())
            body.extend(b"\r\n")
        field("chat_id",chat)
        if len(photos)==1:
            method="sendPhoto"
            field("caption",caption)
            field("photo",photos[0])
        else:
            method="sendMediaGroup"
            media=[{"type":"photo","media":f"attach://card{i}"} for i in range(len(photos))]
            media[0]["caption"]=caption
            field("media",json.dumps(media))
            for i,photo in enumerate(photos):
                field(f"card{i}",photo)
        body.extend(f"--{boundary}--\r\n".encode())
        req=Request(self.base+method,bytes(body),{"Content-Type":"multipart/form-data; boundary="+boundary})
        with urlopen(req,timeout=100) as response:
            result=json.load(response)["result"]
            messages=result if isinstance(result,list) else [result]
            if len(messages)!=len(photos) or not all(m.get("photo") for m in messages):
                raise RuntimeError("Album incomplete")
