#!/usr/bin/env bash
# Re-fetch the raw inputs for scripts/import.ts into data/raw (gitignored).
# Needs an authenticated `gh` CLI.
set -euo pipefail
cd "$(dirname "$0")/../data" && mkdir -p raw && cd raw
curl -sfL https://build.fhir.org/signatures.html -o signatures.html
for repo in HL7/fhir-ig-publisher:120 FHIR/sushi:100; do
  name=${repo%%:*}; n=${repo##*:}
  gh issue list -R "$name" --state all --limit "$n" \
    --json number,title,body,state,stateReason,labels,author,assignees,createdAt,updatedAt,closedAt,comments,url > "${name/\//_}.json"
done
# Display names for everyone who appears as author, assignee or commenter.
jq -r '.[] | .author.login, (.assignees[].login), (.comments[].author.login // empty)' HL7_fhir-ig-publisher.json FHIR_sushi.json | sort -u > logins.txt
while read -r l; do printf '%s\t%s\n' "$l" "$(gh api "users/$l" --jq '.name // ""' 2>/dev/null)"; done < logins.txt > names.tsv
echo "fetched into $(pwd)"
