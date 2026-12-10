# Add this block to your Claude Code statusline script (after `input=$(cat)`).
# It atomically caches Claude Code's own `rate_limits` payload for `herdr-agent-usage`.
# Requires `jq`.
#
# Every open Claude Code session runs this with the limits it saw on its own last turn, so an
# idle session can report old numbers. For each window the later `resets_at` wins, then the
# higher `used_percentage`; `updated_at` only moves when this session's numbers were kept.
# `printf`, not `echo`: /bin/sh on macOS expands `\n` in echo, which breaks the JSON.

if printf '%s' "$input" | jq -e '.rate_limits.five_hour or .rate_limits.seven_day' >/dev/null 2>&1; then
  _usage_dir="${HOME}/.cache/herdr-agent-usage"
  mkdir -p "$_usage_dir"
  _usage_tmp="${_usage_dir}/claude.json.$$"
  _usage_old=$(cat "${_usage_dir}/claude.json" 2>/dev/null)
  if printf '%s' "$input" | jq -c --argjson now "$(date +%s)" --arg old "$_usage_old" '
    def pick($new; $old):
      if $new == null then $old
      elif $old == null then $new
      elif ($new.resets_at // 0) != ($old.resets_at // 0) then
        if ($new.resets_at // 0) > ($old.resets_at // 0) then $new else $old end
      elif ($new.used_percentage // 0) >= ($old.used_percentage // 0) then $new
      else $old end;
    ((try ($old | fromjson) catch null) | if type == "object" then . else {} end) as $prev
    | .rate_limits as $new
    | pick($new.five_hour; $prev.five_hour) as $five
    | pick($new.seven_day; $prev.seven_day) as $seven
    | (($new.five_hour == null or $five == $new.five_hour)
       and ($new.seven_day == null or $seven == $new.seven_day)) as $fresh
    | {
        updated_at: (if $fresh then $now else ($prev.updated_at // $now) end),
        five_hour: $five,
        seven_day: $seven
      }' > "$_usage_tmp" 2>/dev/null; then
    mv -f "$_usage_tmp" "${_usage_dir}/claude.json"
  else
    rm -f "$_usage_tmp"
  fi
fi
