# Small official Python image
FROM python:3.12-slim

# Don't write .pyc files; print logs immediately (no buffering)
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Install dependencies first: this layer is cached until requirements.txt changes
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Then copy the code
COPY . .

# Render (and most hosts) tell the app which port to use via $PORT.
# --proxy-headers: the app sits behind Render's proxy, so every request seems to come
# from the proxy. This makes uvicorn read the visitor's real IP from X-Forwarded-For,
# which the per-IP login limit needs. Only safe because the container port is not
# reachable directly from the internet, only through the proxy.
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
