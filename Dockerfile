FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY config/ config/
COPY tools/ tools/
COPY grader.py .
COPY page/v2/build.py page/v2/build.py

ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["python3", "tools/run_job.py"]
