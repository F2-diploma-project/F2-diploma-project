#!/usr/bin/env bash
# Local load-test stand: the production compose file (deploy/) under its own project name, on ports 8080/8443.
#   ./stand.sh up        build and start (first time: cd ../../../deploy && ./init-env.sh localhost)
#   ./stand.sh operator  create the operator load.operator1 the seed signs in with
#   ./stand.sh stats     CPU and memory of the stand's containers
#   ./stand.sh down      stop and delete the stand with all its data
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
deploy="$here/../../../deploy"
compose=(docker compose -p b2b-load --project-directory "$deploy" -f "$deploy/docker-compose.prod.yml" -f "$here/stand.ports.yml")

case "${1:-}" in
  up) "${compose[@]}" up -d --build --wait ;;
  operator)
    "${compose[@]}" exec -T -e OPERATOR_PASSWORD="${OPERATOR_PASSWORD:-LoadTest-Operator-2026}" api \
      node dist/cli/create-operator.js --login load.operator1 --name "Оператор навантаження" ;;
  stats) docker stats --no-stream $("${compose[@]}" ps -q) ;;
  down) "${compose[@]}" down -v ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
