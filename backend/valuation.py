"""
Carbon and ecosystem-service valuation per hectare of mangrove, shared by the
demo pipeline endpoints (api.py) and the real-data endpoints (historical_routes.py).
Literature values; areas always come from the data.
"""

C_STOCK_TC_HA    = 900.0         # tonne C / ha (tropical mangrove, above + below ground + soil)
CO2_PER_TC       = 3.67          # tCO2 per tC (molecular weight ratio)
SEQ_RATE_TCO2_HA = 6.0           # tCO2 sequestered / ha / year
CARBON_PRICE_INR = 1250.0        # ₹ / tCO2 (voluntary carbon market)
CARBON_PRICE_USD = 15.0          # $ / tCO2
INR_PER_USD      = 83.0

# Ecosystem services (₹ / ha / year) — literature values for the Konkan coast
ESV = {
    "fisheries":          150000,
    "coastal_protection":  80000,
    "carbon_market":        7500,  # 6 tCO2 × ₹1,250
    "biodiversity":        20000,
}
ESV_TOTAL = sum(ESV.values())  # ₹2,57,500 / ha / year


def carbon_metrics(ha: float) -> dict:
    stock_tco2 = ha * C_STOCK_TC_HA * CO2_PER_TC
    annual_seq = ha * SEQ_RATE_TCO2_HA
    return {
        "area_ha": round(ha, 2),
        "carbon_stock_tco2": round(stock_tco2, 0),
        "annual_seq_tco2": round(annual_seq, 1),
        "carbon_value_inr": round(annual_seq * CARBON_PRICE_INR, 0),
        "carbon_value_usd": round(annual_seq * CARBON_PRICE_USD, 0),
    }


def economic_metrics(ha: float) -> dict:
    return {
        "area_ha": round(ha, 2),
        "fisheries_inr":          round(ha * ESV["fisheries"], 0),
        "coastal_protection_inr": round(ha * ESV["coastal_protection"], 0),
        "carbon_market_inr":      round(ha * ESV["carbon_market"], 0),
        "biodiversity_inr":       round(ha * ESV["biodiversity"], 0),
        "total_inr":              round(ha * ESV_TOTAL, 0),
        "total_usd":              round(ha * ESV_TOTAL / INR_PER_USD, 0),
    }


CONSTANTS = {
    "carbon_stock_tc_per_ha": C_STOCK_TC_HA,
    "co2_per_tc": CO2_PER_TC,
    "seq_rate_tco2_per_ha_yr": SEQ_RATE_TCO2_HA,
    "carbon_price_inr_per_tco2": CARBON_PRICE_INR,
    "esv_inr_per_ha_yr": ESV,
    "esv_total_inr_per_ha_yr": ESV_TOTAL,
}
