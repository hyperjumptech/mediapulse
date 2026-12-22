#!/usr/bin/env bash
set -euo pipefail

services_json="${SERVICES_JSON:?SERVICES_JSON is required}"
coolify_url="${COOLIFY_URL:?COOLIFY_URL is required}"
coolify_token="${COOLIFY_API_TOKEN:?COOLIFY_API_TOKEN is required}"
skip_vpn="${SKIP_VPN:-false}"

cleanup() {
  if [ "$skip_vpn" != "true" ]; then
    sudo wg-quick down wg0 >/dev/null 2>&1 || true
    sudo rm -f /etc/wireguard/wg0.conf
  fi
}
trap cleanup EXIT

coolify() {
  curl --fail --silent --show-error \
    --retry 3 \
    --retry-all-errors \
    --retry-delay 3 \
    --connect-timeout 10 \
    --max-time 60 \
    --header "Authorization: Bearer ${coolify_token}" \
    --header "Content-Type: application/json" \
    "$@"
}

connect_vpn() {
  if ! command -v wg-quick >/dev/null 2>&1; then
    sudo apt-get update -qq
    sudo apt-get install -y -qq wireguard-tools >/dev/null
  fi
  printf "%s" "${WIREGUARD_CONFIG_B64:?WIREGUARD_CONFIG_B64 is required}" |
    base64 --decode | sudo tee /etc/wireguard/wg0.conf >/dev/null
  sudo chmod 600 /etc/wireguard/wg0.conf
  sudo wg-quick up wg0 >/dev/null

  local attempt
  for attempt in $(seq 1 15); do
    if coolify --retry 0 --max-time 5 "${coolify_url}/api/v1/version" >/dev/null 2>&1; then
      echo "WireGuard connected (${attempt} checks)."
      return 0
    fi
    sleep 2
  done
  return 1
}

if [ "$skip_vpn" != "true" ] && ! connect_vpn; then
  echo "::error::Could not reach Coolify over WireGuard; no service was deployed."
  exit 1
fi

applications="$(coolify "${coolify_url}/api/v1/applications")"

service_count="$(jq 'length' <<<"$services_json")"
failed_services=()
summary_rows=()

for index in $(seq 0 $((service_count - 1))); do
  service="$(jq -r ".[$index].service" <<<"$services_json")"
  app_name="$(jq -r ".[$index].image" <<<"$services_json")"
  app_uuid="$(jq -r --arg name "$app_name" '[.[] | select(.name == $name)][0].uuid // empty' <<<"$applications")"

  if [ -z "$app_uuid" ]; then
    echo "::error::${service}: no Coolify application named ${app_name}."
    failed_services+=("$service")
    summary_rows+=("| ${service} | no app named \`${app_name}\` |")
    continue
  fi

  echo "Deploying ${service} (${app_name})..."
  if coolify --request POST --data "{\"uuid\":\"${app_uuid}\"}" "${coolify_url}/api/v1/deploy" >/dev/null; then
    summary_rows+=("| ${service} | queued |")
  else
    echo "::error::${service}: deploy request failed."
    failed_services+=("$service")
    summary_rows+=("| ${service} | failed |")
  fi
done

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Coolify deploys"
    echo
    echo "| Service | Result |"
    echo "| --- | --- |"
    printf "%s\n" "${summary_rows[@]}"
  } >>"$GITHUB_STEP_SUMMARY"
fi

if [ "${#failed_services[@]}" -gt 0 ]; then
  echo "::error::Deploy failed for: ${failed_services[*]}"
  exit 1
fi

echo "Queued ${service_count} deploy(s)."
