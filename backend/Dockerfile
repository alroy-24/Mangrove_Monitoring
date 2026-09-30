FROM python:3.11-slim

WORKDIR /app

# Install dependencies first for layer caching
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./backend/
# What the API serves: the real-data belt outputs (outputs/real) and the original demo pipeline
COPY mangrove_loss_prediction/outputs/ ./mangrove_loss_prediction/outputs/
COPY mangrove_loss_prediction/models/  ./mangrove_loss_prediction/models/
# Code used by the live tracker, the real-data routes and the pipeline itself
COPY mangrove_loss_prediction/config.py mangrove_loss_prediction/regions.py mangrove_loss_prediction/ee_auth.py \
     ./mangrove_loss_prediction/
COPY mangrove_loss_prediction/utils/      ./mangrove_loss_prediction/utils/
COPY mangrove_loss_prediction/realtime/   ./mangrove_loss_prediction/realtime/
COPY mangrove_loss_prediction/historical/ ./mangrove_loss_prediction/historical/

ENV PYTHONUNBUFFERED=1 PYTHONUTF8=1

EXPOSE 8000

# Alerts, watch zones, tracker state and evidence imagery live in backend/data: mount a volume there
VOLUME ["/app/backend/data"]

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=4)"

# Run from backend/ so PROJECT_DIR resolves to /app/mangrove_loss_prediction
WORKDIR /app/backend
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-graceful-shutdown", "3"]
