set -eu
umask 077
S=$(mktemp -d /private/tmp/CB-261226-E53E-RC2.2-QA-loop1.XXXXXX)
echo "$S" >run/synthetic/M.root
M=$(cat prep/M.root)
mkdir -p "$S"/{neutral,tmp,qa-tools,projects,test-home/{.codex,.paseo}}
printf 'CB-261226-E53E-RC2.2-QA\nM\n' >"$S/.qa-marker"
cp "$M/candidate.zip" "$S";cp "$M/qa-tools/qa-hold.mjs" run/tools/sse.cjs "$S/qa-tools"
echo '{"version":1,"pluginsEnabled":true,"features":{"webUi":{"enabled":true}},"daemon":{"listen":"127.0.0.1:19972","relay":{"enabled":false}}}' >"$S/test-home/.paseo/config.json"
echo 'cli_auth_credentials_store="file"
openai_base_url="http://127.0.0.1:19979/v1"' >"$S/test-home/.codex/config.toml"
echo '{"OPENAI_API_KEY":"synthetic-loopback-only"}' >"$S/test-home/.codex/auth.json"
S=$(cat run/synthetic/M.root); h="$S/test-home"; cli=$(command -v paseo); nodebin=$(command -v node); qaIsolated(){ env -i PATH="$PATH" HOME="$h" USERPROFILE="$h" CODEX_HOME="$h/.codex" PASEO_HOME="$h/.paseo" CORE_BOT_LOCAL_PORT=19972 TMPDIR="$S/tmp" TMP="$S/tmp" TEMP="$S/tmp" XDG_CONFIG_HOME="$h/.config" XDG_CACHE_HOME="$h/.cache" XDG_DATA_HOME="$h/.local/share" LANG=en_US.UTF-8 "$@"; };
cd "$S/neutral"
qaIsolated "$cli" --home "$h/.paseo" daemon start --timeout 20 >/dev/null
id=$(cat "$h/.paseo/server-id")
[[ $id = srv_* && $id != srv_R3JFOLOzPJot ]]
cd "$Q"
for file in loop.cjs loopproject.cjs browser.cjs synjob.cjs reviewsyn.cjs tunnel21.cjs;do sed -i '' "s/srv_BRhrIlCdyIQs/$id/g" "run/tools/$file";done
qaIsolated node run/tools/loopproject.cjs "$S" "$cli" >run/synthetic/loopprojects.json
node run/tools/loop.cjs loopinstall loopinstall.cjs install
cd "$S";exec env -i PATH="$PATH" HOME="$h" TMPDIR="$S/tmp" node qa-tools/sse.cjs "$R/synthetic" 19979
