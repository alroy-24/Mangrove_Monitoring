"""
Study regions for the real-data pipeline: India's major mangrove belts, each
split into tiles small enough to process on a laptop at 30 m (<= ~6M pixels).

A tile is a lat/lng box with its own 30 m grid; tiles never overlap, so their
areas add up. A belt (Konkan, Sundarbans, ...) is the unit a risk model is
trained and evaluated on; every tile of the belt gets its own forecast maps.

Boxes were drawn around the Global Mangrove Watch 2020 extent (surveyed at
100 m). Tiles on a land border mask out the neighbouring country's side
(`border`), using LSIB boundaries (approximate along border rivers).
The two southern belts (added 2026-11-18) were drawn around the GMW 2020 clusters
in Goa, Karnataka, Kerala and Tamil Nadu (Sri Lanka kept out of every box).
Not covered: small patches outside these boxes (e.g. the Gulf of Khambhat and
south Gujarat, Kasaragod, the Nicobar Islands).
"""

BELTS = [
    {"key": "konkan", "name": "Konkan coast", "state": "Maharashtra", "coast": "West"},
    {"key": "kachchh", "name": "Gulf of Kachchh", "state": "Gujarat", "coast": "West"},
    {"key": "sundarbans", "name": "Sundarbans", "state": "West Bengal", "coast": "East"},
    {"key": "godavari_krishna", "name": "Godavari–Krishna deltas", "state": "Andhra Pradesh", "coast": "East"},
    {"key": "bhitarkanika", "name": "Bhitarkanika–Mahanadi", "state": "Odisha", "coast": "East"},
    {"key": "andaman", "name": "Andaman Islands", "state": "Andaman & Nicobar", "coast": "Islands"},
    {"key": "southwest_coast", "name": "South-west coast", "state": "Goa, Karnataka & Kerala", "coast": "West"},
    {"key": "tamil_nadu", "name": "Tamil Nadu coast", "state": "Tamil Nadu", "coast": "East"},
]


def _tile(slug, name, belt, lat, lng, border=None):
    return {"slug": slug, "name": name, "belt": belt, "lat_bounds": lat, "lng_bounds": lng,
            "resolution_m": 30, "border": border or []}


TILES = [
    # Konkan, north to south
    _tile("palghar_coast", "Palghar coast (Vaitarna–Dahanu)", "konkan", (19.50, 20.15), (72.63, 72.92)),
    _tile("mumbai_thane_creeks", "Mumbai–Thane creeks", "konkan", (18.85, 19.50), (72.75, 73.10)),
    _tile("raigad_north", "Raigad north (Karanja–Dharamtar–Alibag)", "konkan", (18.40, 18.85), (72.85, 73.12)),
    _tile("raigad_south", "Raigad south (Revdanda–Murud–Shrivardhan)", "konkan", (17.83, 18.40), (72.88, 73.26)),
    _tile("ratnagiri", "Ratnagiri (Dabhol–Jaigad–Vijaydurg)", "konkan", (16.58, 17.83), (73.10, 73.47)),
    _tile("sindhudurg", "Sindhudurg (Devgad–Malvan–Terekhol)", "konkan", (15.73, 16.58), (73.30, 73.76)),
    # Gulf of Kachchh
    _tile("kori_creek_north", "Kori & Sir creeks", "kachchh", (23.55, 23.92), (67.95, 68.70), ["Pakistan"]),
    _tile("kori_creek_south", "Kori creek south", "kachchh", (23.20, 23.55), (68.30, 68.75)),
    _tile("kachchh_north_shore", "Gulf north shore (Mundra–Kandla)", "kachchh", (22.70, 23.10), (69.40, 70.40)),
    _tile("jamnagar_west", "Gulf south shore west (Okha–Salaya)", "kachchh", (22.20, 22.70), (69.00, 69.65)),
    _tile("jamnagar_east", "Gulf south shore east (Jamnagar–Jodiya)", "kachchh", (22.20, 22.70), (69.65, 70.35)),
    # Sundarbans (India side)
    _tile("sundarbans_west", "Sundarbans west (Sagar–Patharpratima)", "sundarbans", (21.50, 22.30), (88.00, 88.50),
          ["Bangladesh"]),
    _tile("sundarbans_central", "Sundarbans central", "sundarbans", (21.50, 22.30), (88.50, 88.80), ["Bangladesh"]),
    _tile("sundarbans_east", "Sundarbans east (tiger reserve)", "sundarbans", (21.50, 22.30), (88.80, 89.12),
          ["Bangladesh"]),
    # Godavari–Krishna
    _tile("godavari_delta", "Godavari delta (Coringa)", "godavari_krishna", (16.42, 17.02), (82.05, 82.40)),
    _tile("krishna_mouth", "Krishna mouth (Nizampatnam)", "godavari_krishna", (15.68, 15.95), (80.55, 81.10)),
    _tile("machilipatnam", "Krishna delta (Machilipatnam)", "godavari_krishna", (15.95, 16.42), (80.95, 81.50)),
    # Odisha
    _tile("bhitarkanika", "Bhitarkanika", "bhitarkanika", (20.55, 21.15), (86.75, 87.10)),
    _tile("mahanadi_delta", "Mahanadi delta (Paradip)", "bhitarkanika", (20.20, 20.55), (86.60, 86.90)),
    # Andaman Islands, north to south
    _tile("north_andaman", "North Andaman (Diglipur)", "andaman", (13.25, 13.80), (92.75, 93.15)),
    _tile("north_andaman_south", "North Andaman (Mayabunder)", "andaman", (12.80, 13.25), (92.60, 93.10)),
    _tile("middle_andaman", "Middle Andaman", "andaman", (12.40, 12.80), (92.60, 93.05)),
    _tile("baratang", "Middle Andaman south (Baratang)", "andaman", (12.00, 12.40), (92.60, 93.20)),
    _tile("south_andaman", "South Andaman & Havelock", "andaman", (11.35, 12.00), (92.40, 93.10)),
    _tile("little_andaman", "Little Andaman", "andaman", (10.50, 11.10), (92.20, 92.65)),
    # South-west coast, north to south (Goa starts where Sindhudurg ends, 15.73 N)
    _tile("goa_estuaries", "Goa (Mandovi–Zuari–Chapora)", "southwest_coast", (14.95, 15.73), (73.68, 74.10)),
    _tile("uttara_kannada", "Uttara Kannada (Karwar–Kumta–Honnavar)", "southwest_coast", (14.10, 14.95), (74.05, 74.50)),
    _tile("udupi_kundapura", "Udupi–Kundapura estuaries", "southwest_coast", (12.80, 13.90), (74.60, 74.95)),
    _tile("kannur", "Kannur (Valapattanam–Kuppam)", "southwest_coast", (11.70, 12.20), (75.15, 75.45)),
    _tile("kochi", "Kochi (Vembanad backwaters)", "southwest_coast", (9.75, 10.30), (76.15, 76.40)),
    # Tamil Nadu, north to south (Palk Bay box stops at 79.40 E, west of Sri Lanka's islands)
    _tile("pichavaram", "Pichavaram (Vellar–Coleroon)", "tamil_nadu", (11.20, 11.55), (79.65, 79.90)),
    _tile("muthupet", "Muthupet & Point Calimere", "tamil_nadu", (10.15, 10.45), (79.15, 79.90)),
    _tile("palk_bay", "Palk Bay (Rameswaram–Mandapam)", "tamil_nadu", (9.15, 9.90), (78.85, 79.40)),
    _tile("thoothukudi", "Thoothukudi (Punnakayal)", "tamil_nadu", (8.50, 8.85), (78.00, 78.25)),
]

BY_SLUG = {t["slug"]: t for t in TILES}
BELT_BY_KEY = {b["key"]: b for b in BELTS}
DEFAULT_TILE = "mumbai_thane_creeks"


def tile(slug: str) -> dict:
    try:
        return BY_SLUG[slug]
    except KeyError:
        raise KeyError(f"Unknown region {slug!r}; choose from {', '.join(BY_SLUG)}") from None


def belt_tiles(belt_key: str) -> list:
    return [t for t in TILES if t["belt"] == belt_key]


def live_region(slug: str) -> dict:
    """The four keys the live tracker stores with its saved state (config.LIVE_REGION format)."""
    t = tile(slug)
    return {"name": t["name"], "lat_bounds": t["lat_bounds"], "lng_bounds": t["lng_bounds"],
            "resolution_m": t["resolution_m"]}
