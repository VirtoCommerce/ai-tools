§11a item 8 (offline half): every run.json carries the k6 version, the image's sha256, the HTTP protocol used and the
reset id. Inputs are what the harness writer `K6_Platform/pipeline/write-run-json.mjs` (VCST-6059) produced on fixture
inputs during the build, marked synthetic. The live half — every real run's run.json, and sampled stock equal to the
golden values after a restore — is in the acceptance runbook.
