# Explicit giant census profile

Routine `report-candidates` and verification retain their current participant and freshness rules. They do not provide a complete historical census: their intake excludes five-person, full, invalidated and removed map entries.

An authenticated controller can explicitly request `profile=giant-census-v1` with level 4 and the existing bounded half-open discovery window. The census inventory reads retained challenge/observation history and location coordinates. It does not require a surviving current map row, current vacancy, or current level. It requires a level-4 observation before the fixed window end. All pages use the existing challenge-key cursor and 500-row limit. Consumers must preserve challenge identity and reconcile repeated POIs before dispatch.

Contract-2 candidate-giant verification can request the same profile. It still requires the exact completed target/Agent observation, upload, matching challenge and unchanged current fields. Only the participant policy differs: 0–5 inclusive and strictly below positive capacity. Counts above five and full sites are distinct rejection reasons. Unknown capacity, missing receipt, conflicting evidence and changes after verification never qualify. The response echoes the profile, so a client can reject an older deployment that ignores the parameter. Other target kinds cannot opt in.

This adds no scheduler, admission route, credential, lease, table migration or publication. Existing return/restoration and authorization checks remain in force. Deployment requires the user's explicit release approval; tests are not evidence of live deployment or real device acceptance.
