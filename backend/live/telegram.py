"""
Minimal Telegram Bot API client (stdlib only).

Linking works by long-polling getUpdates, so no public webhook URL is needed:
a zone's link opens `t.me/<bot>?start=<token>`; when the person presses Start,
the bot receives "/start <token>" and the zone is bound to that chat. The same
works in a group via `?startgroup=<token>` (message "/start@<bot> <token>").

Token: create a bot with @BotFather and put TELEGRAM_BOT_TOKEN in backend/.env.
"""

import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request

logger = logging.getLogger("mangrove_api.telegram")

API = "https://api.telegram.org/bot{token}/{method}"
POLL_TIMEOUT_S = 10      # long-poll length; short so shutdown isn't held up
TOKEN_RE = re.compile(r"\d+:[A-Za-z0-9_-]+")


class TelegramError(Exception):
    pass


class TelegramBot:
    def __init__(self, token: str = None):
        self.token = (token or "").strip() or None
        self.username = None
        self._offset = 0

    @property
    def configured(self) -> bool:
        return bool(self.token)

    def _call(self, method: str, params: dict = None, timeout: float = 15):
        # The token is part of the URL, so no exception text that might contain
        # the URL is ever passed on: every failure becomes a token-free message.
        if not TOKEN_RE.fullmatch(self.token or ""):
            raise TelegramError("TELEGRAM_BOT_TOKEN is malformed (expected digits:letters, no spaces)")
        data = urllib.parse.urlencode(params or {}).encode()
        req = urllib.request.Request(API.format(token=self.token, method=method), data=data)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                body = json.loads(r.read())
        except urllib.error.HTTPError as exc:
            try:
                body = json.loads(exc.read() or b"{}")
            except ValueError:
                raise TelegramError(f"HTTP {exc.code} from Telegram") from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", None) or type(exc).__name__
            raise TelegramError(f"network error: {reason}") from None
        except Exception as exc:
            raise TelegramError(f"request failed: {type(exc).__name__}") from None
        if not body.get("ok"):
            raise TelegramError(body.get("description", "unknown Telegram error"))
        return body["result"]

    def connect(self) -> str:
        """Validate the token; returns the bot's @username."""
        self.username = self._call("getMe")["username"]
        return self.username

    def send(self, chat_id: int, html: str):
        self._call("sendMessage", {
            "chat_id": chat_id, "text": html, "parse_mode": "HTML",
            "disable_web_page_preview": "true",
        })

    def poll_starts(self, timeout: int = POLL_TIMEOUT_S) -> list:
        """
        One long-poll for new messages (timeout=0: return at once). Returns
        [(token, chat_id, chat_title)] for every "/start <token>" received (private chat or group).
        Each call also tells Telegram that the updates before `offset` were handled.
        """
        updates = self._call("getUpdates", {
            "offset": self._offset, "timeout": timeout,
            "allowed_updates": json.dumps(["message"]),
        }, timeout=timeout + 10)
        starts = []
        for u in updates:
            self._offset = u["update_id"] + 1
            msg = u.get("message") or {}
            parts = (msg.get("text") or "").split()
            if len(parts) == 2 and parts[0].split("@")[0] == "/start":
                chat = msg["chat"]
                title = chat.get("title") or " ".join(
                    x for x in (chat.get("first_name"), chat.get("last_name")) if x) or str(chat["id"])
                starts.append((parts[1], chat["id"], title))
        return starts

    def links(self, link_token: str) -> dict:
        if not self.username:
            return {}
        return {
            "personal": f"https://t.me/{self.username}?start={link_token}",
            "group": f"https://t.me/{self.username}?startgroup={link_token}",
        }
