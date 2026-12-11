"""
The one-shot tracker run (backend/live/run_once.py, used by the GitHub Actions workflow) and the
laptop's view-only mode, offline: fake real-data sources (from test_live_regions) and a fake bot.
"""

import asyncio

import pytest
from fastapi import HTTPException

from test_live_regions import SLUGS, _monitor  # noqa: F401  (also sets up sys.path)

from live import routes, run_once  # noqa: E402
from live.monitor import EARTH_ENGINE, SIMULATION, LiveMonitor  # noqa: E402
from live.store import AlertStore  # noqa: E402
from live.zones import ZoneService  # noqa: E402

BOX = dict(lat_min=10.0, lat_max=10.5, lng_min=80.0, lng_max=80.5)    # the fake regions' grid


class FakeBot:
    """TelegramBot stand-in: queued batches of /start updates, records sent messages."""
    configured = True

    def __init__(self, batches=()):
        self.username = None
        self._offset = 0
        self._batches = [list(b) for b in batches]
        self.sent = []

    def connect(self):
        self.username = "test_bot"
        return self.username

    def poll_starts(self, timeout=10):
        assert timeout == 0                     # a one-shot run must not long-poll
        if not self._batches:
            return []
        batch = self._batches.pop(0)
        self._offset += max(1, len(batch))      # a batch of other messages still advances the offset
        return batch

    def send(self, chat_id, html):
        self.sent.append((chat_id, html))

    def links(self, token):
        return {}


def _zones(store, bot):
    return ZoneService(store, bot, lambda event, data: None)


def test_one_shot_run_catches_up_stops_and_sends_every_confirmation(tmp_path, monkeypatch):
    monkeypatch.setattr(run_once, "RESTORED_MARK", tmp_path / ".restored")

    async def main():
        mon, store = _monitor(tmp_path, monkeypatch)
        bot = FakeBot()
        zones = _zones(store, bot)
        zone = store.create_zone(name="Everything", link_token="tok", language="en", **BOX)
        store.update_zone(zone["id"], telegram_chat_id=42, telegram_chat_title="Team")
        mon.on_confirmed = zones.alert_confirmed

        code = await run_once.run(mon, zones, None, allow_fresh=True)    # first run: no saved state yet
        assert code == 0
        assert not mon.running and mon.caught_up
        assert mon._task.done()
        assert (tmp_path / ".restored").exists()
        for slug in SLUGS:
            assert (tmp_path / "state" / f"{slug}.pkl").exists()
        confirmed = [a for a in store.list_alerts(EARTH_ENGINE, limit=10_000) if a["confirmed_at"]]
        assert confirmed, "the simulated passes should confirm at least one clearing"
        # every message went out before run() returned
        assert len(bot.sent) == len(confirmed) and {c for c, _ in bot.sent} == {42}
        return store

    store = asyncio.run(main())

    async def again():
        # next scheduled run: restores both regions, nothing new to process, nothing re-sent
        mon = LiveMonitor(store, tmp_path, tmp_path / "state", ee_project="test",
                          default_mode=EARTH_ENGINE, region_slugs=SLUGS)
        mon._ee_ready = True
        bot = FakeBot()
        zones = _zones(store, bot)
        mon.on_confirmed = zones.alert_confirmed
        assert await run_once.run(mon, zones, None) == 0
        assert bot.sent == []
    asyncio.run(again())


def test_regions_without_usable_state_are_found_before_anything_is_touched(tmp_path, monkeypatch):
    monkeypatch.setattr(run_once, "RESTORED_MARK", tmp_path / ".restored")

    async def main():
        mon, _ = _monitor(tmp_path, monkeypatch)
        await run_once.track(mon)
    asyncio.run(main())

    state = tmp_path / "state"
    assert run_once.unusable_regions(state, SLUGS) == []
    (state / "bhitarkanika.pkl").write_bytes(b"not a pickle")
    assert run_once.unusable_regions(state, SLUGS) == ["bhitarkanika"]
    (state / "bhitarkanika.pkl").unlink()
    assert run_once.unusable_regions(state, SLUGS) == ["bhitarkanika"]


def test_run_refuses_a_region_without_state_unless_allowed(tmp_path, monkeypatch):
    monkeypatch.setattr(run_once, "RESTORED_MARK", tmp_path / ".restored")

    async def main():
        mon, store = _monitor(tmp_path, monkeypatch)          # no saved state at all
        code = await run_once.run(mon, _zones(store, FakeBot()), None)
        assert code == 1
        assert not mon.running and mon._task is None           # nothing processed
        assert not (tmp_path / ".restored").exists()           # the workflow won't upload this state
    asyncio.run(main())


def test_linking_reads_every_pending_start_and_confirms_them(tmp_path):
    async def main():
        store = AlertStore(tmp_path / "alerts.db")
        z1 = store.create_zone(name="A", link_token="aaa", language="en", **BOX)
        z2 = store.create_zone(name="B", link_token="bbb", language="hi", **BOX)
        bot = FakeBot([[("aaa", 1, "Alice")], [], [("zzz", 9, "Stranger"), ("bbb", -100, "Group")]])
        zones = _zones(store, bot)
        assert await run_once.link_chats(zones) == 2
        await asyncio.get_running_loop().shutdown_default_executor()
        assert store.get_zone(z1["id"])["telegram_chat_id"] == 1
        assert store.get_zone(z2["id"])["telegram_chat_id"] == -100
        assert sorted(c for c, _ in bot.sent) == [-100, 1]       # each linked chat gets a welcome
        assert bot._batches == []                                 # stopped only after an empty read
    asyncio.run(main())


def test_view_only_copy_cannot_track_or_wipe_real_data(tmp_path, monkeypatch):
    monkeypatch.setattr(routes, "VIEW_ONLY", True)

    async def main():
        mon, _ = _monitor(tmp_path, monkeypatch)
        monkeypatch.setattr(routes, "_monitor", mon)
        assert mon.mode == EARTH_ENGINE
        for call in (routes.live_start(routes.StartRequest()),
                     routes.live_reset(None),
                     routes.live_reset(routes.ResetRequest(mode=EARTH_ENGINE))):
            with pytest.raises(HTTPException) as exc:
                await call
            assert exc.value.status_code == 409
        assert not mon.running
        assert routes.live_status()["view_only"] is True
        # switching to the simulation demo stays possible (saved real-data state is kept)
        await routes.live_reset(routes.ResetRequest(mode=SIMULATION))
        assert mon.mode == SIMULATION
    asyncio.run(main())
