FROM python:3.12-slim

WORKDIR /app/presentation

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements.txt /app/presentation/requirements.txt
RUN pip install --no-cache-dir -r /app/presentation/requirements.txt

COPY . /app/presentation
RUN mkdir -p /app/presentation/data/qontext_memory /app/presentation/outputs

EXPOSE 8000

CMD ["uvicorn", "src.api.server:app", "--host", "0.0.0.0", "--port", "8000"]
