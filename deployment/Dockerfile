FROM node:24-slim AS web
WORKDIR /web
COPY experiment_page/package.json experiment_page/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY experiment_page/ ./
RUN npm run build

FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.6 /uv /bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev
ENV PATH="/app/.venv/bin:${PATH}" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY ai/ ai/
COPY backend/ backend/
COPY database/ database/
COPY gateway/ gateway/
COPY simulation/ simulation/
COPY --from=web /web/dist/ experiment_page/dist/
CMD ["python", "-m", "uvicorn", "backend.app:app", "--host", "0.0.0.0", "--port", "8000"]
