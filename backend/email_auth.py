"""Password hashing and Resend delivery for email authentication."""

import os

import requests
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import HTTPException

password_hasher = PasswordHasher()


def password_matches(encoded: str, password: str) -> bool:
    try:
        return password_hasher.verify(encoded, password)
    except VerificationError:
        return False


def send_signup_code(email: str, code: str) -> None:
    send_code(email, code, "verification")


def send_reset_code(email: str, code: str) -> None:
    send_code(email, code, "password reset")


def send_code(email: str, code: str, purpose: str) -> None:
    api_key = os.getenv("RESEND_API_KEY")
    if not api_key:
        raise HTTPException(503, "Email verification is not configured.")
    try:
        response = requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "from": os.getenv("RESEND_FROM", "Ehsaavya <onboarding@resend.dev>"),
                "to": [email],
                "subject": f"Your Ehsaavya {purpose} code",
                "text": f"Your {purpose} code is {code}. It expires in 10 minutes.",
            },
            timeout=8,
        )
    except requests.RequestException as error:
        raise HTTPException(503, "Could not send the code. Please try again.") from error
    if response.status_code == 403 and "onboarding@resend.dev" in os.getenv("RESEND_FROM", "onboarding@resend.dev"):
        raise HTTPException(503, "The test sender may only send to the Resend account email. Use a verified sender domain for other addresses.")
    if not response.ok:
        raise HTTPException(503, "Could not send the code. Please try again.")
