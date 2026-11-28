"""Time-based one-time passwords and encrypted authenticator secrets."""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from cryptography.fernet import Fernet, InvalidToken


def _fernet(key: str) -> Fernet:
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeEncodeError) as exc:
        raise ValueError("MFA_ENCRYPTION_KEY must be a valid Fernet key.") from exc


def generate_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def encrypt_totp_secret(secret: str, key: str) -> str:
    return _fernet(key).encrypt(secret.encode("ascii")).decode("ascii")


def decrypt_totp_secret(encrypted_secret: str, key: str) -> str:
    try:
        return _fernet(key).decrypt(encrypted_secret.encode("ascii")).decode("ascii")
    except (InvalidToken, UnicodeEncodeError, UnicodeDecodeError) as exc:
        raise ValueError("Stored authenticator secret cannot be decrypted.") from exc


def verify_totp(secret: str, code: str, *, at_time: int | None = None, valid_window: int = 1) -> bool:
    if len(code) != 6 or not code.isdigit():
        return False
    try:
        padded_secret = secret + ("=" * ((8 - len(secret) % 8) % 8))
        key = base64.b32decode(padded_secret, casefold=True)
    except (ValueError, base64.binascii.Error):
        return False

    timestamp = int(time.time()) if at_time is None else at_time
    counter = timestamp // 30
    for offset in range(-valid_window, valid_window + 1):
        digest = hmac.new(key, struct.pack(">Q", counter + offset), hashlib.sha1).digest()
        offset_bits = digest[-1] & 0x0F
        binary = struct.unpack(">I", digest[offset_bits : offset_bits + 4])[0] & 0x7FFFFFFF
        expected = f"{binary % 1_000_000:06d}"
        if hmac.compare_digest(expected, code):
            return True
    return False


def authenticator_uri(secret: str, email: str, issuer: str = "Homo Project") -> str:
    label = quote(f"{issuer}:{email}")
    return (
        f"otpauth://totp/{label}?secret={quote(secret)}&issuer={quote(issuer)}"
        "&algorithm=SHA1&digits=6&period=30"
    )
