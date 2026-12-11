# Same Python minor version as the laptop: the tracker's saved state is a pickle
FROM python:3.12-slim

WORKDIR /app

# Install dependencies first for layer caching (exact versions: see the file's header)
COPY backend/requirements-server.txt ./
RUN pip install --no-cache-dir -r requirements-server.txt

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
# GMW 2020 mangrove + India-side masks per tile (~1 MB; .dockerignore lets only these through).
# A live region that starts fresh (new region, or a reset) uses them, as on the laptop.
COPY mangrove_loss_prediction/data/ ./mangrove_loss_prediction/data/

# MALLOC_ARENA_MAX: fewer glibc malloc arenas for the tracker's threads, so less memory on a small VM
ENV PYTHONUNBUFFERED=1 PYTHONUTF8=1 MALLOC_ARENA_MAX=2

EXPOSE 8000

# Alerts, watch zones, tracker state and evidence imagery live in backend/data: mount a volume there
VOLUME ["/app/backend/data"]

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/health', timeout=4)"

# Run from backend/ so PROJECT_DIR resolves to /app/mangrove_loss_prediction
WORKDIR /app/backend
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000", "--timeout-graceful-shutdown", "3"]
