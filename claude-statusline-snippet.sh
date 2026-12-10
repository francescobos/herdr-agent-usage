# Add this block to your Claude Code statusline script (after `input=$(cat)`).
# It atomically caches Claude Code's own `rate_limits` payload for `herdr-agent-usage`.
# Requires `jq`.

if echo "$input" | jq -e '.rate_limits.five_hour or .rate_limits.seven_day' >/dev/null 2>&1; then
  _usage_dir="${HOME}/.cache/herdr-agent-usage"
  mkdir -p "$_usage_dir"
  _usage_tmp="${_usage_dir}/claude.json.$$"
  if echo "$input" | jq -c --argjson now "$(date +%s)" '{
    updated_at: $now,
    five_hour: (.rate_limits.five_hour // null),
    seven_day: (.rate_limits.seven_day // null)
  }' > "$_usage_tmp" 2>/dev/null; then
    mv -f "$_usage_tmp" "${_usage_dir}/claude.json"
  else
    rm -f "$_usage_tmp"
  fi
fi
