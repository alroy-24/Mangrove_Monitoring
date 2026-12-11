"""
One catch-up run of real-data tracking, then exit: what the scheduled GitHub Actions job runs
(.github/workflows/live-tracker.yml, DEPLOY.md §6). Details in live/run_once.py.

    cd backend && python track_once.py [--allow-fresh] [--triage-minutes N]
"""

import logging
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND_DIR.parent / "mangrove_loss_prediction"))   # config, regions, realtime

try:
    from dotenv import load_dotenv
    load_dotenv(BACKEND_DIR / ".env")      # before config is imported: it reads LIVE_REGIONS
except ImportError:
    pass

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"),
                    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s", datefmt="%H:%M:%S")
# The workflow log of a public repository is public: no HTTP client request lines
for _name in ("urllib3", "googleapiclient", "google_auth_httplib2", "httpx"):
    logging.getLogger(_name).setLevel(logging.WARNING)

from live.run_once import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
