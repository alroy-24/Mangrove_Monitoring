FROM python:3.11-slim

WORKDIR /app

# Install dependencies first for layer caching
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend source and pre-generated ML artifacts
COPY backend/ ./backend/
COPY mangrove_loss_prediction/outputs/ ./mangrove_loss_prediction/outputs/
COPY mangrove_loss_prediction/models/  ./mangrove_loss_prediction/models/
# Code used by the live-tracking endpoints (/api/live)
COPY mangrove_loss_prediction/config.py ./mangrove_loss_prediction/
COPY mangrove_loss_prediction/utils/    ./mangrove_loss_prediction/utils/
COPY mangrove_loss_prediction/realtime/ ./mangrove_loss_prediction/realtime/

ENV PYTHONUNBUFFERED=1

EXPOSE 8000

# Run from backend/ so Path(__file__).parent resolves to /app/backend
# and PROJECT_DIR resolves to /app/mangrove_loss_prediction
WORKDIR /app/backend
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000"]
