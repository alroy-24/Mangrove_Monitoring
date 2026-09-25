"""Near-real-time tracking: alert store, monitor service and /api/live routes."""

from .routes import router, on_startup, on_shutdown

__all__ = ["router", "on_startup", "on_shutdown"]
