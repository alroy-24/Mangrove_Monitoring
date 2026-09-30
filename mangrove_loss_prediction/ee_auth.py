"""
Earth Engine initialisation for both a laptop and a server.

  laptop   `earthengine authenticate` once; user credentials are picked up automatically
  server   a service-account key (user OAuth can't run unattended in a container):
             EE_SERVICE_ACCOUNT_KEY=/path/to/key.json      or
             EE_SERVICE_ACCOUNT_JSON='{"type": "service_account", ...}'   (the key itself, e.g. a secret)
           The service account must be registered for Earth Engine on the project.
"""

import json
import os

_done = set()


def initialize(project: str):
    """Initialise Earth Engine once per project (safe to call repeatedly, from any thread)."""
    import ee
    if project in _done:
        return
    key_json = os.getenv("EE_SERVICE_ACCOUNT_JSON")
    key_file = os.getenv("EE_SERVICE_ACCOUNT_KEY")
    if key_json or key_file:
        if not key_json:
            with open(key_file, encoding="utf-8") as f:
                key_json = f.read()
        email = json.loads(key_json)["client_email"]
        ee.Initialize(ee.ServiceAccountCredentials(email, key_data=key_json), project=project)
    else:
        ee.Initialize(project=project)
    _done.add(project)
