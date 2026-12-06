# 手元と CI の検証用の DB(本番と同じ PostgreSQL 15 に、pgTAP を入れたもの)
FROM postgres:15
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-15-pgtap libtap-parser-sourcehandler-pgtap-perl && rm -rf /var/lib/apt/lists/*
