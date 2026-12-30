#!/bin/sh
# Makes the fixture site in $1/site and its bare repo in $1/site.git. Run from the root of the checkout.
set -eu
out=$1
mkdir -p "$out/site"
git archive HEAD sample-site | tar -x -C "$out/site" --strip-components=1
cp spike/probe.mjs "$out/site/src/probe.mjs"
cd "$out/site"
sed -i '1i import { probe } from "./src/probe.mjs";\nconsole.log(`PROBE ${JSON.stringify(probe("build"))}`);' astro.config.mjs
cat > src/pages/probe.astro <<'PAGE'
---
import { probe } from "@/probe.mjs";
const found = JSON.stringify(probe("render"));
---

<html><body><pre id="probe" set:text={`PROBE ${found} END`} /></body></html>
PAGE
git init -q -b main
git -c core.autocrlf=false add -A
git -c user.name=Developer -c user.email=developer@example.invalid -c commit.gpgsign=false -c core.hooksPath= commit -qm 'The site'
git clone -q --bare . ../site.git
