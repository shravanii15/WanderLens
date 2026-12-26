"""Accounts and sign-in sessions.

These tables are never granted to the wanderlens_app role that reads trips, so only
this module's queries, on the owner connection, can see them.

Passwords and recovery codes are stored as salted scrypt hashes, session tokens as SHA-256.
"""

import hashlib
import hmac
import secrets
from uuid import UUID

from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool

SESSION_DAYS = 180
MAX_SESSIONS = 10


class EmailTaken(Exception):
    pass


def hash_secret(secret: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(secret.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}${digest.hex()}"


def matches(secret: str, stored: str | None) -> bool:
    # hash even when there is nothing to compare, so timing does not reveal who has an account
    salt, _, _ = (stored or f"{'0' * 32}$").partition("$")
    return hmac.compare_digest(hash_secret(secret, bytes.fromhex(salt)), stored or "")


def new_recovery_code() -> str:
    letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # none that look alike
    return "-".join("".join(secrets.choice(letters) for _ in range(4)) for _ in range(4))


def plain_code(code: str) -> str:
    return code.replace("-", "").replace(" ", "").upper()


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class AccountStore:
    def __init__(self, pool: ConnectionPool):
        self.pool = pool

    def _one(self, query: str, params: tuple) -> dict | None:
        with self.pool.connection() as conn:
            return conn.execute(query, params).fetchone()

    def _run(self, query: str, params: tuple) -> None:
        with self.pool.connection() as conn:
            conn.execute(query, params)

    def create(self, email: str, name: str, password: str) -> tuple[UUID, str]:
        code = new_recovery_code()
        try:
            row = self._one(
                "INSERT INTO accounts (email, name, password_hash, recovery_hash) "
                "VALUES (%s, %s, %s, %s) RETURNING account_id",
                (email, name, hash_secret(password), hash_secret(plain_code(code))),
            )
        except UniqueViolation as error:
            raise EmailTaken from error
        return row["account_id"], code

    def sign_in(self, email: str, password: str) -> UUID | None:
        row = self._one("SELECT account_id, password_hash FROM accounts WHERE email = %s", (email,))
        good = matches(password, row["password_hash"] if row else None)
        return row["account_id"] if row and good else None

    def reset(self, email: str, code: str, password: str) -> tuple[UUID, str] | None:
        """A forgotten password: the recovery code works once and is replaced."""
        row = self._one("SELECT account_id, recovery_hash FROM accounts WHERE email = %s", (email,))
        good = matches(plain_code(code), row["recovery_hash"] if row else None)
        if not (row and good):
            return None
        fresh = new_recovery_code()
        self._run(
            "UPDATE accounts SET password_hash = %s, recovery_hash = %s WHERE account_id = %s",
            (hash_secret(password), hash_secret(plain_code(fresh)), row["account_id"]),
        )
        self.end_all_sessions(row["account_id"])
        return row["account_id"], fresh

    def change_password(self, account_id: UUID, current: str, password: str) -> bool:
        row = self._one("SELECT password_hash FROM accounts WHERE account_id = %s", (account_id,))
        if not row or (row["password_hash"] and not matches(current, row["password_hash"])):
            return False
        self._run(
            "UPDATE accounts SET password_hash = %s WHERE account_id = %s",
            (hash_secret(password), account_id),
        )
        return True

    def google(self, sub: str, email: str, name: str) -> UUID:
        if row := self._one("SELECT account_id FROM accounts WHERE google_sub = %s", (sub,)):
            return row["account_id"]
        if row := self._one("SELECT account_id FROM accounts WHERE email = %s", (email,)):
            # Nobody proved they own this address when the password was set, so Google,
            # which did, takes over: the old password and every session stop working.
            self._run(
                "UPDATE accounts SET google_sub = %s, password_hash = NULL, "
                "recovery_hash = NULL WHERE account_id = %s",
                (sub, row["account_id"]),
            )
            self.end_all_sessions(row["account_id"])
            return row["account_id"]
        row = self._one(
            "INSERT INTO accounts (email, name, google_sub) VALUES (%s, %s, %s) "
            "RETURNING account_id",
            (email, name, sub),
        )
        return row["account_id"]

    def start_session(self, account_id: UUID) -> str:
        token = secrets.token_urlsafe(32)
        with self.pool.connection() as conn:
            conn.execute(
                "INSERT INTO sessions (token_hash, account_id, expires_at) "
                "VALUES (%s, %s, now() + make_interval(days => %s))",
                (_token_hash(token), account_id, SESSION_DAYS),
            )
            conn.execute(
                "DELETE FROM sessions WHERE account_id = %s AND (expires_at < now() OR token_hash "
                "NOT IN (SELECT token_hash FROM sessions WHERE account_id = %s "
                "ORDER BY expires_at DESC LIMIT %s))",
                (account_id, account_id, MAX_SESSIONS),
            )
        return token

    def who(self, token: str) -> dict | None:
        return self._one(
            "SELECT a.account_id, a.email, a.name, a.data, a.password_hash IS NOT NULL "
            "AS has_password FROM sessions s JOIN accounts a USING (account_id) "
            "WHERE s.token_hash = %s AND s.expires_at > now()",
            (_token_hash(token),),
        )

    def end_session(self, token: str) -> None:
        self._run("DELETE FROM sessions WHERE token_hash = %s", (_token_hash(token),))

    def end_all_sessions(self, account_id: UUID) -> None:
        self._run("DELETE FROM sessions WHERE account_id = %s", (account_id,))

    def update(self, account_id: UUID, name: str | None, data: dict | None) -> None:
        self._run(
            "UPDATE accounts SET name = coalesce(%s, name), data = coalesce(%s, data) "
            "WHERE account_id = %s",
            (name, None if data is None else Jsonb(data), account_id),
        )

    def claim_trips(self, device_user: str, account_user: str) -> None:
        """Trips saved on this phone before signing in move into the account."""
        self._run("UPDATE trips SET user_id = %s WHERE user_id = %s", (account_user, device_user))

    def delete(self, account_id: UUID, account_user: str) -> None:
        with self.pool.connection() as conn, conn.transaction():
            conn.execute("DELETE FROM trips WHERE user_id = %s", (account_user,))
            conn.execute("DELETE FROM accounts WHERE account_id = %s", (account_id,))
