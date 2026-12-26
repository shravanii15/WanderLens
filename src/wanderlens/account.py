"""Sign-up, sign-in (email or Google), and the person's own settings."""

import hashlib
import json
import logging
import os
from typing import Annotated
from uuid import UUID

import jwt
from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from wanderlens.db.accounts import SESSION_DAYS, AccountStore, EmailTaken
from wanderlens.limits import RateLimiter

COOKIE = "wl_session"
GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs"
MAX_DATA = 50_000  # characters of saved places, stamps and settings
log = logging.getLogger(__name__)


class Email(BaseModel):
    email: str = Field(max_length=254, pattern=r"^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$")

    @field_validator("email")
    @classmethod
    def tidy(cls, value: str) -> str:
        return value.strip().lower()


class SignUp(Email):
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(default="", max_length=60)


class SignIn(Email):
    password: str = Field(min_length=1, max_length=128)


class Reset(Email):
    code: str = Field(min_length=16, max_length=40)
    password: str = Field(min_length=8, max_length=128)


class Google(BaseModel):
    credential: str = Field(min_length=20, max_length=4096)


class NewPassword(BaseModel):
    current: str = Field(default="", max_length=128)
    password: str = Field(min_length=8, max_length=128)


class Changes(BaseModel):
    name: str | None = Field(default=None, max_length=60)
    data: dict[str, str] | None = None

    @field_validator("data")
    @classmethod
    def not_too_big(cls, value):
        if value is not None and len(json.dumps(value)) > MAX_DATA:
            raise ValueError("That is more than an account can hold.")
        return value


class Profile(BaseModel):
    email: str
    name: str
    data: dict[str, str]
    has_password: bool


class Me(BaseModel):
    account: Profile | None
    google_client_id: str | None
    # shown once, when an account is made or its password reset
    recovery_code: str | None = None


def google_claims(credential: str, client_id: str) -> dict:
    """Check the signature, audience and expiry of a Google sign-in token."""
    key = jwt.PyJWKClient(GOOGLE_KEYS).get_signing_key_from_jwt(credential)
    claims = jwt.decode(credential, key.key, algorithms=["RS256"], audience=client_id, leeway=10)
    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise jwt.InvalidIssuerError("not from Google")
    if not claims.get("email_verified"):
        raise jwt.InvalidTokenError("address not verified")
    return claims


class Accounts:
    def __init__(self, store: AccountStore | None, verify_google=google_claims):
        self.store = store
        self.verify_google = verify_google
        self.tries = RateLimiter(window=900)  # per address, whatever network the guesses use

    def current(self, request: Request) -> dict | None:
        token = request.cookies.get(COOKIE)
        return self.store.who(token) if token and self.store else None

    def user_id(self, request: Request, device_key: str) -> str:
        """Who owns what is saved: the account when signed in, otherwise this phone."""
        found = self.current(request)
        if found:
            return f"acct:{found['account_id']}"
        return hashlib.sha256(device_key.encode()).hexdigest()

    def router(self) -> APIRouter:
        router = APIRouter(prefix="/api/account")
        DeviceKey = Annotated[str, Header(min_length=32, max_length=128)]

        def db() -> AccountStore:
            if not self.store:
                raise HTTPException(503, "Accounts are not set up on this server.")
            return self.store

        def signed_in(request: Request) -> dict:
            db()
            if not (found := self.current(request)):
                raise HTTPException(401, "Sign in first.")
            return found

        def slow_down(email: str) -> None:
            if not self.tries.allow(email, 10):
                raise HTTPException(429, "Too many tries. Wait fifteen minutes.")

        def me(found: dict | None, code: str | None = None) -> Me:
            return Me(
                account=Profile(**{k: found[k] for k in Profile.model_fields}) if found else None,
                google_client_id=os.getenv("GOOGLE_CLIENT_ID") or None,
                recovery_code=code,
            )

        def welcome(
            account_id: UUID,
            request: Request,
            response: Response,
            device_key: str,
            code: str | None = None,
        ) -> Me:
            store = db()
            store.claim_trips(hashlib.sha256(device_key.encode()).hexdigest(), f"acct:{account_id}")
            token = store.start_session(account_id)
            proto = request.headers.get("x-forwarded-proto", request.url.scheme)
            response.set_cookie(
                COOKIE,
                token,
                max_age=SESSION_DAYS * 86400,
                httponly=True,  # page scripts cannot read it
                secure=proto == "https",
                samesite="lax",  # other sites cannot act with it
            )
            return me(store.who(token), code)

        @router.get("", response_model=Me)
        def whoami(request: Request):
            return me(self.current(request))

        @router.post("/register", response_model=Me)
        def register(body: SignUp, request: Request, response: Response, x_device_key: DeviceKey):
            slow_down(body.email)
            name = body.name.strip() or body.email.split("@")[0]
            try:
                account_id, code = db().create(body.email, name, body.password)
            except EmailTaken as error:
                raise HTTPException(409, "That email already has an account. Sign in.") from error
            return welcome(account_id, request, response, x_device_key, code)

        @router.post("/login", response_model=Me)
        def login(body: SignIn, request: Request, response: Response, x_device_key: DeviceKey):
            slow_down(body.email)
            if not (account_id := db().sign_in(body.email, body.password)):
                raise HTTPException(401, "That email and password do not match.")
            return welcome(account_id, request, response, x_device_key)

        @router.post("/reset", response_model=Me)
        def reset(body: Reset, request: Request, response: Response, x_device_key: DeviceKey):
            slow_down(body.email)
            if not (done := db().reset(body.email, body.code, body.password)):
                raise HTTPException(401, "That email and recovery code do not match.")
            return welcome(done[0], request, response, x_device_key, done[1])

        @router.post("/google", response_model=Me)
        def google(body: Google, request: Request, response: Response, x_device_key: DeviceKey):
            store = db()
            client_id = os.getenv("GOOGLE_CLIENT_ID")
            if not client_id:
                raise HTTPException(503, "Google sign-in is not set up yet.")
            try:
                claims = self.verify_google(body.credential, client_id)
            except jwt.PyJWTError as error:
                log.info("Google sign-in refused: %s", error)
                raise HTTPException(401, "Google sign-in did not work. Try again.") from error
            email = claims["email"].lower()
            name = (claims.get("given_name") or email.split("@")[0])[:60]
            account_id = store.google(claims["sub"], email, name)
            return welcome(account_id, request, response, x_device_key)

        @router.post("/logout", status_code=204)
        def logout(request: Request, response: Response):
            if (token := request.cookies.get(COOKIE)) and self.store:
                self.store.end_session(token)
            response.delete_cookie(COOKIE)

        @router.patch("", status_code=204)
        def change(body: Changes, request: Request):
            found = signed_in(request)
            db().update(found["account_id"], body.name and body.name.strip(), body.data)

        @router.post("/password", status_code=204)
        def password(body: NewPassword, request: Request):
            found = signed_in(request)
            slow_down(found["email"])
            if not db().change_password(found["account_id"], body.current, body.password):
                raise HTTPException(401, "Your current password is not right.")

        @router.delete("", status_code=204)
        def delete(request: Request, response: Response):
            found = signed_in(request)
            db().delete(found["account_id"], f"acct:{found['account_id']}")
            response.delete_cookie(COOKIE)

        return router
