"""
Watch zones: user-drawn rectangles that send a Telegram message when a loss
alert inside them is CONFIRMED.

Sending happens in a worker thread so a slow or failing Telegram call never
stalls satellite processing; the outcome is recorded on the zone.
"""

import asyncio
import html
import logging
import secrets

from .store import AlertStore
from .telegram import TelegramBot, TelegramError

logger = logging.getLogger("mangrove_api.zones")


class ZoneService:
    def __init__(self, store: AlertStore, bot: TelegramBot, publish):
        self.store = store
        self.bot = bot
        self._publish = publish          # (event, data) -> None, the monitor's SSE fan-out
        self.bot_error = None

    # ── CRUD ─────────────────────────────────────────────────────────────────

    def _view(self, zone: dict) -> dict:
        z = {k: v for k, v in zone.items() if k != "link_token"}
        z["linked"] = zone["telegram_chat_id"] is not None
        z["links"] = self.bot.links(zone["link_token"])
        return z

    def list(self) -> list:
        return [self._view(z) for z in self.store.list_zones()]

    def create(self, name: str, lat_min: float, lat_max: float, lng_min: float, lng_max: float) -> dict:
        zone = self.store.create_zone(name=name, lat_min=lat_min, lat_max=lat_max, lng_min=lng_min,
                                      lng_max=lng_max, link_token=secrets.token_urlsafe(9))
        self._changed()
        return self._view(zone)

    def delete(self, zone_id: int) -> bool:
        ok = self.store.delete_zone(zone_id)
        if ok:
            self._changed()
        return ok

    def telegram_status(self) -> dict:
        return {"configured": self.bot.configured, "bot_username": self.bot.username, "error": self.bot_error}

    def _changed(self):
        # Telegram status travels with the zone list: links depend on the bot being connected
        self._publish("telegram", self.telegram_status())
        self._publish("zones", self.list())

    # ── Telegram linking ─────────────────────────────────────────────────────

    async def poll_forever(self):
        """Background task: bind chats that pressed Start on a zone's link."""
        try:
            await asyncio.to_thread(self.bot.connect)
            self.bot_error = None
            logger.info("Telegram bot @%s connected", self.bot.username)
            self._changed()                               # links now available
        except TelegramError as exc:
            self.bot_error = str(exc)
            logger.error("Telegram bot not usable: %s", exc)
            self._changed()
            return
        while True:
            try:
                for token, chat_id, title in await asyncio.to_thread(self.bot.poll_starts):
                    self._link(token, chat_id, title)
            except asyncio.CancelledError:
                raise
            except Exception as exc:                      # never let the poller die silently
                self.bot_error = str(exc) if isinstance(exc, TelegramError) else f"poller error: {type(exc).__name__}"
                logger.warning("Telegram poll failed: %s", self.bot_error)
                await asyncio.sleep(15)
            else:
                self.bot_error = None

    def _link(self, token: str, chat_id: int, title: str):
        zone = self.store.zone_by_token(token)
        if zone is None:
            return
        self.store.update_zone(zone["id"], telegram_chat_id=chat_id, telegram_chat_title=title, last_error=None)
        self._send(zone["id"], chat_id,
                   f"✅ Linked to watch zone <b>{html.escape(zone['name'])}</b>.\n"
                   f"You'll get a message whenever mangrove loss is confirmed inside it.")
        self._changed()

    # ── Notifications ────────────────────────────────────────────────────────

    def alert_confirmed(self, alert: dict):
        for zone in self.store.zones_overlapping(alert["lat_min"], alert["lat_max"],
                                                 alert["lng_min"], alert["lng_max"]):
            if zone["telegram_chat_id"] is not None:
                self._send(zone["id"], zone["telegram_chat_id"], self._alert_message(zone, alert))

    def send_test(self, zone_id: int):
        zone = self.store.get_zone(zone_id)
        if zone is None:
            raise KeyError(zone_id)
        if zone["telegram_chat_id"] is None:
            raise ValueError("Zone is not linked to a Telegram chat yet")
        self._send(zone["id"], zone["telegram_chat_id"],
                   f"🔔 Test message for watch zone <b>{html.escape(zone['name'])}</b>. Notifications are working.")

    @staticmethod
    def _alert_message(zone: dict, a: dict) -> str:
        simulated = a["source"] == "simulation"
        maps = f"https://www.google.com/maps?q={a['lat']},{a['lng']}"
        area = f"{a['area_ha']:.2f}" if a["area_ha"] < 10 else f"{a['area_ha']:,.0f}"
        return (
            (f"🧪 <b>[SIMULATED DATA]</b>\n" if simulated else "")
            + f"🌿 <b>Mangrove loss confirmed</b> in <b>{html.escape(zone['name'])}</b>\n\n"
            f"Alert #{a['id']} · ~{area} ha · {round(a['confidence'] * 100)}% confidence\n"
            f"First detected {a['first_detected']} ({a['detected_by']})\n"
            f"Confirmed {a['confirmed_at']} ({a['confirmed_by']})\n"
            f"📍 <a href=\"{maps}\">{a['lat']:.4f}°N, {a['lng']:.4f}°E</a>\n\n"
            f"Please verify in the field and mark it on the Live page."
        )

    def _send(self, zone_id: int, chat_id: int, text: str):
        """Fire-and-forget. Must be called from the event loop (all callers are)."""
        loop = asyncio.get_running_loop()

        def work():
            try:
                self.bot.send(chat_id, text)
                self.store.record_zone_notification(zone_id)
            except TelegramError as exc:
                logger.warning("Telegram send to zone %s failed: %s", zone_id, exc)
                self.store.record_zone_notification(zone_id, error=str(exc))
            loop.call_soon_threadsafe(self._changed)

        loop.run_in_executor(None, work)
