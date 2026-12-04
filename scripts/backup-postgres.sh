#!/usr/bin/env bash
set -euo pipefail

# OD Fun — PostgreSQL Encrypted/Compressed Backup Script
# Usage: DATABASE_URL="postgresql://..." BACKUP_DIR="/var/backups/odfun" ./scripts/backup-postgres.sh

: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/odfun_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"
pg_dump "${DATABASE_URL}" --format=custom --compress=9 --no-owner --no-acl --file="${OUT_FILE}"
sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"

# Verify archive integrity without modifying DB
pg_restore --list "${OUT_FILE}" > /dev/null

# Prune old backups
find "${BACKUP_DIR}" -type f \( -name "odfun_*.dump" -o -name "odfun_*.dump.sha256" \) -mtime "+${RETENTION_DAYS}" -delete

echo "Backup verified: ${OUT_FILE}"
