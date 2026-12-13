# EVIDENCE

All commands were run on the build host in `/home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm` (Lane C). Times are UTC.

## Environment

```
$ paseo --version
0.20.0
$ node --version
v25.7.0
$ npm --version
11.10.1
$ node -e "console.log(require('./node_modules/@getpaseo/plugin/package.json').version)"
0.20.0
```

## Guardrail: no install, no enable

The plugin was **not** installed or enabled (explicit GO is required). `paseo plugin ls` was snapshotted before and after all work; the two snapshots are byte-identical.

```
$ paseo plugin ls | wc -l
41
$ diff <(before) <(after); echo "diff exit=$?"
diff exit=0
```

Before snapshot (2026-12-08T06:31:57Z, before any source was written):

<details><summary>`paseo plugin ls` (before)</summary>

```
PLUGIN                       STATUS      ENABLED   SOURCE                                                                         REVISION                                  DIRECTORY                                                                                                                       ERROR                                                                               
advisor-suggestions          disabled    no        /home/x/.paseo/worktrees/27cqyezv/powerful-gopher/plugins/advisor-suggestions  -                                         /home/x/.paseo/worktrees/27cqyezv/powerful-gopher/plugins/advisor-suggestions                                                                                                                                       
beads-viewer                 disabled    no        npm:beads-viewer                                                               0.6.0                                     /home/x/.paseo/plugins/beads-viewer/8edd1392-1b22-405f-8a9c-c685f8ab5775/node_modules/beads-viewer                                                                                                                  
better-paseo                 disabled    no        plugins.paseo.sh/roundreddot/better-paseo                                      6a273d9957e04c5eecc9de92eac83686a202623c  /home/x/.paseo/plugins/better-paseo/58e2e202-031b-4ed0-aeb2-83fff4be3b40/checkout                                                                                                                                   
cloudflare-public-link       disabled    no        plugins.paseo.sh/applixodoo/cloudflare-public-link                             ff53c5bb88ab723d729a4f98859507116b7b7f5e  /home/x/.paseo/plugins/cloudflare-public-link/ae5d51c6-3de9-4144-9865-69cfde7f4645/checkout                                                                                                                         
customize                    disabled    no        npm:@koinzhang/paseo-plugin-customize                                          0.3.0                                     /home/x/.paseo/plugins/customize/a8e677d3-5f1b-494c-8e95-3883c9f56ed8/node_modules/@koinzhang/paseo-plugin-customize                                                                                                
firstmate                    disabled    no        npm:@gpambrozio/paseo-firstmate                                                0.4.1                                     /home/x/.paseo/plugins/firstmate/16c94dba-e20c-49f4-93c5-d732d2f3ded6/node_modules/@gpambrozio/paseo-firstmate                                                                                                      
history                      disabled    no        plugins.paseo.sh/stevecastaneda/history                                        1.0.0                                     /home/x/.paseo/plugins/history/ec5cbbc2-6ad9-4853-a59f-bc80b0d20afc/node_modules/@stevecastaneda/paseo-history                                                                                                      
http-tunnel                  disabled    no        plugins.paseo.sh/lyhu/tunnel                                                   0.3.2                                     /home/x/.paseo/plugins/http-tunnel/dd16dfe8-5a7a-4af9-81ee-e81d5509a5b6/node_modules/paseo-plugin-tunnel                                                                                                            
local-decider                disabled    no        plugins.paseo.sh/ziptie-soft/local-decider                                     2.3.0                                     /home/x/.paseo/plugins/local-decider/e8e1cf8f-caff-4b3b-bb56-3a8dc1df0405/node_modules/@ziptie-soft/paseo-plugin-local-decider                                                                                      
model-gate                   disabled    no        /home/x/paseo-plugins/plugins/model-gate                                       -                                         /home/x/paseo-plugins/plugins/model-gate                                                                                                                                                                            
paperclip-paseo-plugin       disabled    no        /home/x/paperclip-workspace/paperclip-paseo-plugin                             -                                         /home/x/paperclip-workspace/paperclip-paseo-plugin                                                                                                                                                                  
paseo-agent-manager          disabled    no        /home/x/paseo-agent-manager                                                    -                                         /home/x/paseo-agent-manager                                                                                                                                                                                         
paseo-agent-team             disabled    no        plugins.paseo.sh/gyuha/agent-team                                              5870a3ff19902c1819f032af8077a5ff782d010a  /home/x/.paseo/plugins/paseo-agent-team/9c962ab3-7101-4488-aa24-73abf3e829b6/checkout                                                                                                                               
paseo-bm                     running     yes       npm:paseo-bm-plugin                                                            0.9.0                                     /home/x/.paseo/plugins/paseo-bm/422ee1c0-6121-4c15-b275-4224663e469b/node_modules/paseo-bm-plugin                                                                                                                   
paseo-bots                   disabled    no        plugins.paseo.sh/oliexe/bots                                                   0.3.1                                     /home/x/.paseo/plugins/paseo-bots/b3c52c0d-3df2-4f01-9e3b-80c2047ba85d/node_modules/@oliexe/paseo-bots                                                                                                              
paseo-canvas                 running     yes       npm:paseo-canvas                                                               0.3.0                                     /home/x/.paseo/plugins/paseo-canvas/7fefce20-3f58-411f-96f2-0fa4edac874a/node_modules/paseo-canvas                                                                                                                  
paseo-dashboard              disabled    no        /home/x/paseo-dashboard                                                        -                                         /home/x/paseo-dashboard                                                                                                                                                                                             
paseo-mail                   running     yes       plugins.paseo.sh/lerenn/mail                                                   2a4bc0fdad03b9db137e24e928ea93c8061933b3  /home/x/.paseo/plugins/paseo-mail/a05602eb-7d6d-4702-9b60-d15ea152ffc9/checkout                                                                                                                                     
paseo-opencode-designs       disabled    no        /home/x/paseo-opencode-designs                                                 -                                         /home/x/paseo-opencode-designs                                                                                                                                                                                      
paseo-opencode-rate-limit    failed      yes       /home/x/.paseo/plugins/paseo-opencode-rate-limit                               -                                         /home/x/.paseo/plugins/paseo-opencode-rate-limit                                                                                The "path" argument must be of type string or an instance of URL. Received undefined
paseo-playbooks              disabled    no        plugins.paseo.sh/lerenn/playbooks                                              54087b0d540fff452a1b1f796b6c0d243f001c38  /home/x/.paseo/plugins/paseo-playbooks/d3fa2382-05cd-407b-bff2-d871d98c2dc3/checkout                                                                                                                                
paseo-prompt-manager         disabled    no        npm:@yannelli/paseo-prompt-manager                                             0.5.0                                     /home/x/.paseo/plugins/paseo-prompt-manager/11d4c908-d8db-4962-8033-3fbdcb5a4eaf/node_modules/@yannelli/paseo-prompt-manager                                                                                        
paseo-session-inbox          disabled    no        plugins.paseo.sh/js2me/pulse                                                   2198a9d871beb88cd63387cf6b2fa903bc0fbdf8  /home/x/.paseo/plugins/paseo-session-inbox/62544606-4ffa-4c09-8ffe-2da8107083b3/checkout                                                                                                                            
paseo-session-reader         running     yes       /home/x/paseo-session-reader                                                   -                                         /home/x/paseo-session-reader                                                                                                                                                                                        
paseo-sidechat               disabled    no        plugins.paseo.sh/moyf/sidechat                                                 e1ce6025d864a4f7768ca45e40110971b1f65e57  /home/x/.paseo/plugins/paseo-sidechat/28ed098d-4e4e-4d7e-b742-b873377747ee/checkout                                                                                                                                 
paseo-taskwarrior-dashboard  running     yes       /home/x/paseo-taskwarrior-dashboard                                            -                                         /home/x/paseo-taskwarrior-dashboard                                                                                                                                                                                 
paseo-trajectory             disabled    no        plugins.paseo.sh/alexcovizzi/trajectory                                        8e3356d6acd7ff5260ea84947e41ef239fdb9802  /home/x/.paseo/plugins/paseo-trajectory/dbfa79bc-aa56-443d-b223-36e7df6bf8ca/checkout                                                                                                                               
paseo-wg                     running     yes       /home/x/.paseo/plugins/paseo-wg                                                -                                         /home/x/.paseo/plugins/paseo-wg                                                                                                                                                                                     
playbook                     running     yes       /home/x/paseo-plugins/plugins/playbook                                         -                                         /home/x/paseo-plugins/plugins/playbook                                                                                                                                                                              
progress                     disabled    no        npm:@stevecastaneda/paseo-progress                                             1.8.0                                     /home/x/.paseo/plugins/progress/b1f216c8-b853-4090-b30e-eb96cea7d397/node_modules/@stevecastaneda/paseo-progress                                                                                                    
project-groups               running     yes       plugins.paseo.sh/topar12/project-groups                                        84b3a1cbe6fae353abacc5ed999937d2ae1505ec  /home/x/.paseo/plugins/project-groups/b2686931-b7bb-432f-a2fd-fb1d47c5852d/checkout                                                                                                                                 
prompt-enhancer              disabled    no        plugins.paseo.sh/ivolnistov/prompt-enhancer                                    cc8c9efb5c52b6df1f8eb27099dd76745333bce6  /home/x/.paseo/plugins/prompt-enhancer/e41894e1-b0da-4001-b005-85803ac972c0/checkout                                                                                                                                
quality-gate                 disabled    no        /home/x/paseo-plugins/plugins/quality-gate                                     -                                         /home/x/paseo-plugins/plugins/quality-gate                                                                                                                                                                          
read-aloud                   disabled    no        plugins.paseo.sh/average-crumb/read-aloud                                      42425c63022bed8806cfc04827fe4da4b200cd80  /home/x/.paseo/plugins/read-aloud/76c3edac-a054-44ee-9dfd-d9f4315d84a5/checkout                                                                                                                                     
secrets                      running     yes       plugins.paseo.sh/yuruiz/secrets                                                fd8a5939d24aeb86e7d460f0dc8eeb3d4f96ddbf  /home/x/.paseo/plugins/secrets/1cff73a1-8238-49b3-8c1a-b82871e140d4/checkout                                                                                                                                        
setup-monitor                disabled    no        plugins.paseo.sh/stevecastaneda/setup-monitor                                  1.0.0                                     /home/x/.paseo/plugins/setup-monitor/f74229f3-15c9-4544-a455-95d1b46ae2b6/node_modules/@stevecastaneda/paseo-setup-monitor                                                                                          
tangent                      disabled    no        /tmp/opencode/tangent-eval                                                     -                                         /tmp/opencode/tangent-eval                                                                                                                                                                                          
trail                        disabled    no        git:https://github.com/ttquoccuong/paseo-trail.git                             8e3d25f4270a8e9464559c4eefd2fa3889740a90  /home/x/.paseo/plugins/trail/fcee0abf-8618-4cc0-b595-a77af4eb52f3/checkout                                                                                                                                          
tree-sidebar                 disabled    no        plugins.paseo.sh/nightwatcher314/tree-sidebar                                  06f54396ece5f7f3629a2c9eb119880e144012bb  /home/x/.paseo/plugins/tree-sidebar/19d824e2-4db4-49a0-8b80-1a38ddde8e9b/checkout                                                                                                                                   
workspace-links              disabled    no        plugins.paseo.sh/stevecastaneda/workspace-links                                1.0.0                                     /home/x/.paseo/plugins/workspace-links/547fa46a-e103-4557-8d61-a374bb38f742/node_modules/@stevecastaneda/paseo-workspace-links                                                                                      
```

</details>

After snapshot (final check at 2026-12-08T07:19:19Z, after all work; `diff` against the before snapshot exits 0):

<details><summary>`paseo plugin ls` (after)</summary>

```
PLUGIN                       STATUS      ENABLED   SOURCE                                                                         REVISION                                  DIRECTORY                                                                                                                       ERROR                                                                               
advisor-suggestions          disabled    no        /home/x/.paseo/worktrees/27cqyezv/powerful-gopher/plugins/advisor-suggestions  -                                         /home/x/.paseo/worktrees/27cqyezv/powerful-gopher/plugins/advisor-suggestions                                                                                                                                       
beads-viewer                 disabled    no        npm:beads-viewer                                                               0.6.0                                     /home/x/.paseo/plugins/beads-viewer/8edd1392-1b22-405f-8a9c-c685f8ab5775/node_modules/beads-viewer                                                                                                                  
better-paseo                 disabled    no        plugins.paseo.sh/roundreddot/better-paseo                                      6a273d9957e04c5eecc9de92eac83686a202623c  /home/x/.paseo/plugins/better-paseo/58e2e202-031b-4ed0-aeb2-83fff4be3b40/checkout                                                                                                                                   
cloudflare-public-link       disabled    no        plugins.paseo.sh/applixodoo/cloudflare-public-link                             ff53c5bb88ab723d729a4f98859507116b7b7f5e  /home/x/.paseo/plugins/cloudflare-public-link/ae5d51c6-3de9-4144-9865-69cfde7f4645/checkout                                                                                                                         
customize                    disabled    no        npm:@koinzhang/paseo-plugin-customize                                          0.3.0                                     /home/x/.paseo/plugins/customize/a8e677d3-5f1b-494c-8e95-3883c9f56ed8/node_modules/@koinzhang/paseo-plugin-customize                                                                                                
firstmate                    disabled    no        npm:@gpambrozio/paseo-firstmate                                                0.4.1                                     /home/x/.paseo/plugins/firstmate/16c94dba-e20c-49f4-93c5-d732d2f3ded6/node_modules/@gpambrozio/paseo-firstmate                                                                                                      
history                      disabled    no        plugins.paseo.sh/stevecastaneda/history                                        1.0.0                                     /home/x/.paseo/plugins/history/ec5cbbc2-6ad9-4853-a59f-bc80b0d20afc/node_modules/@stevecastaneda/paseo-history                                                                                                      
http-tunnel                  disabled    no        plugins.paseo.sh/lyhu/tunnel                                                   0.3.2                                     /home/x/.paseo/plugins/http-tunnel/dd16dfe8-5a7a-4af9-81ee-e81d5509a5b6/node_modules/paseo-plugin-tunnel                                                                                                            
local-decider                disabled    no        plugins.paseo.sh/ziptie-soft/local-decider                                     2.3.0                                     /home/x/.paseo/plugins/local-decider/e8e1cf8f-caff-4b3b-bb56-3a8dc1df0405/node_modules/@ziptie-soft/paseo-plugin-local-decider                                                                                      
model-gate                   disabled    no        /home/x/paseo-plugins/plugins/model-gate                                       -                                         /home/x/paseo-plugins/plugins/model-gate                                                                                                                                                                            
paperclip-paseo-plugin       disabled    no        /home/x/paperclip-workspace/paperclip-paseo-plugin                             -                                         /home/x/paperclip-workspace/paperclip-paseo-plugin                                                                                                                                                                  
paseo-agent-manager          disabled    no        /home/x/paseo-agent-manager                                                    -                                         /home/x/paseo-agent-manager                                                                                                                                                                                         
paseo-agent-team             disabled    no        plugins.paseo.sh/gyuha/agent-team                                              5870a3ff19902c1819f032af8077a5ff782d010a  /home/x/.paseo/plugins/paseo-agent-team/9c962ab3-7101-4488-aa24-73abf3e829b6/checkout                                                                                                                               
paseo-bm                     running     yes       npm:paseo-bm-plugin                                                            0.9.0                                     /home/x/.paseo/plugins/paseo-bm/422ee1c0-6121-4c15-b275-4224663e469b/node_modules/paseo-bm-plugin                                                                                                                   
paseo-bots                   disabled    no        plugins.paseo.sh/oliexe/bots                                                   0.3.1                                     /home/x/.paseo/plugins/paseo-bots/b3c52c0d-3df2-4f01-9e3b-80c2047ba85d/node_modules/@oliexe/paseo-bots                                                                                                              
paseo-canvas                 running     yes       npm:paseo-canvas                                                               0.3.0                                     /home/x/.paseo/plugins/paseo-canvas/7fefce20-3f58-411f-96f2-0fa4edac874a/node_modules/paseo-canvas                                                                                                                  
paseo-dashboard              disabled    no        /home/x/paseo-dashboard                                                        -                                         /home/x/paseo-dashboard                                                                                                                                                                                             
paseo-mail                   running     yes       plugins.paseo.sh/lerenn/mail                                                   2a4bc0fdad03b9db137e24e928ea93c8061933b3  /home/x/.paseo/plugins/paseo-mail/a05602eb-7d6d-4702-9b60-d15ea152ffc9/checkout                                                                                                                                     
paseo-opencode-designs       disabled    no        /home/x/paseo-opencode-designs                                                 -                                         /home/x/paseo-opencode-designs                                                                                                                                                                                      
paseo-opencode-rate-limit    failed      yes       /home/x/.paseo/plugins/paseo-opencode-rate-limit                               -                                         /home/x/.paseo/plugins/paseo-opencode-rate-limit                                                                                The "path" argument must be of type string or an instance of URL. Received undefined
paseo-playbooks              disabled    no        plugins.paseo.sh/lerenn/playbooks                                              54087b0d540fff452a1b1f796b6c0d243f001c38  /home/x/.paseo/plugins/paseo-playbooks/d3fa2382-05cd-407b-bff2-d871d98c2dc3/checkout                                                                                                                                
paseo-prompt-manager         disabled    no        npm:@yannelli/paseo-prompt-manager                                             0.5.0                                     /home/x/.paseo/plugins/paseo-prompt-manager/11d4c908-d8db-4962-8033-3fbdcb5a4eaf/node_modules/@yannelli/paseo-prompt-manager                                                                                        
paseo-session-inbox          disabled    no        plugins.paseo.sh/js2me/pulse                                                   2198a9d871beb88cd63387cf6b2fa903bc0fbdf8  /home/x/.paseo/plugins/paseo-session-inbox/62544606-4ffa-4c09-8ffe-2da8107083b3/checkout                                                                                                                            
paseo-session-reader         running     yes       /home/x/paseo-session-reader                                                   -                                         /home/x/paseo-session-reader                                                                                                                                                                                        
paseo-sidechat               disabled    no        plugins.paseo.sh/moyf/sidechat                                                 e1ce6025d864a4f7768ca45e40110971b1f65e57  /home/x/.paseo/plugins/paseo-sidechat/28ed098d-4e4e-4d7e-b742-b873377747ee/checkout                                                                                                                                 
paseo-taskwarrior-dashboard  running     yes       /home/x/paseo-taskwarrior-dashboard                                            -                                         /home/x/paseo-taskwarrior-dashboard                                                                                                                                                                                 
paseo-trajectory             disabled    no        plugins.paseo.sh/alexcovizzi/trajectory                                        8e3356d6acd7ff5260ea84947e41ef239fdb9802  /home/x/.paseo/plugins/paseo-trajectory/dbfa79bc-aa56-443d-b223-36e7df6bf8ca/checkout                                                                                                                               
paseo-wg                     running     yes       /home/x/.paseo/plugins/paseo-wg                                                -                                         /home/x/.paseo/plugins/paseo-wg                                                                                                                                                                                     
playbook                     running     yes       /home/x/paseo-plugins/plugins/playbook                                         -                                         /home/x/paseo-plugins/plugins/playbook                                                                                                                                                                              
progress                     disabled    no        npm:@stevecastaneda/paseo-progress                                             1.8.0                                     /home/x/.paseo/plugins/progress/b1f216c8-b853-4090-b30e-eb96cea7d397/node_modules/@stevecastaneda/paseo-progress                                                                                                    
project-groups               running     yes       plugins.paseo.sh/topar12/project-groups                                        84b3a1cbe6fae353abacc5ed999937d2ae1505ec  /home/x/.paseo/plugins/project-groups/b2686931-b7bb-432f-a2fd-fb1d47c5852d/checkout                                                                                                                                 
prompt-enhancer              disabled    no        plugins.paseo.sh/ivolnistov/prompt-enhancer                                    cc8c9efb5c52b6df1f8eb27099dd76745333bce6  /home/x/.paseo/plugins/prompt-enhancer/e41894e1-b0da-4001-b005-85803ac972c0/checkout                                                                                                                                
quality-gate                 disabled    no        /home/x/paseo-plugins/plugins/quality-gate                                     -                                         /home/x/paseo-plugins/plugins/quality-gate                                                                                                                                                                          
read-aloud                   disabled    no        plugins.paseo.sh/average-crumb/read-aloud                                      42425c63022bed8806cfc04827fe4da4b200cd80  /home/x/.paseo/plugins/read-aloud/76c3edac-a054-44ee-9dfd-d9f4315d84a5/checkout                                                                                                                                     
secrets                      running     yes       plugins.paseo.sh/yuruiz/secrets                                                fd8a5939d24aeb86e7d460f0dc8eeb3d4f96ddbf  /home/x/.paseo/plugins/secrets/1cff73a1-8238-49b3-8c1a-b82871e140d4/checkout                                                                                                                                        
setup-monitor                disabled    no        plugins.paseo.sh/stevecastaneda/setup-monitor                                  1.0.0                                     /home/x/.paseo/plugins/setup-monitor/f74229f3-15c9-4544-a455-95d1b46ae2b6/node_modules/@stevecastaneda/paseo-setup-monitor                                                                                          
tangent                      disabled    no        /tmp/opencode/tangent-eval                                                     -                                         /tmp/opencode/tangent-eval                                                                                                                                                                                          
trail                        disabled    no        git:https://github.com/ttquoccuong/paseo-trail.git                             8e3d25f4270a8e9464559c4eefd2fa3889740a90  /home/x/.paseo/plugins/trail/fcee0abf-8618-4cc0-b595-a77af4eb52f3/checkout                                                                                                                                          
tree-sidebar                 disabled    no        plugins.paseo.sh/nightwatcher314/tree-sidebar                                  06f54396ece5f7f3629a2c9eb119880e144012bb  /home/x/.paseo/plugins/tree-sidebar/19d824e2-4db4-49a0-8b80-1a38ddde8e9b/checkout                                                                                                                                   
workspace-links              disabled    no        plugins.paseo.sh/stevecastaneda/workspace-links                                1.0.0                                     /home/x/.paseo/plugins/workspace-links/547fa46a-e103-4557-8d61-a374bb38f742/node_modules/@stevecastaneda/paseo-workspace-links                                                                                      
```

</details>

No `paseo plugin install`, `enable`, `update`, `reload`, `remove` or daemon mutation was run at any point.

## Dependency install

```
$ npm install --no-audit --no-fund
added 363 packages in 17s
```

`@getpaseo/plugin@0.20.0` matches the running daemon (0.20.0).

## Typecheck

```
$ npx tsc --noEmit
$ echo "tsc exit=$?"
tsc exit=0
```

(No diagnostics; exit code 0.)

## Test suite

```
$ npx vitest run
```

```

 RUN  v4.1.12 /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm


 Test Files  11 passed (11)
      Tests  67 passed (67)
   Start at  07:18:43
   Duration  922ms (transform 2.60s, setup 0ms, import 3.56s, tests 1.29s, environment 1ms)
```

11 files / 67 tests: leases and fencing, mailbox ordering + restart recovery + dedupe + backpressure + rate limiting, seats (uniqueness, expiry, ownership), tasks (exclusive claims, caps, idempotent completion, expiry), rotation (quorum, stale-term supersede), Stop protocol (clean abort, fallback, orphan), limits/guards/redaction, spawner (single-spawn, adoption, path guard, cap, protected seat, interrupt-then-archive), agent tools (join/mail/tasks/secrets/rate-limit/abort), engine (end-to-end mail/tasks/stop/restart), and the load smoke.

## Load smoke (50 concurrent calls)

```
$ npx vitest run test/load-smoke.test.ts --reporter=verbose
LOAD_SMOKE {"calls":50,"errors":0,"errorSamples":[],"expectedBackpressure":3,"uniqueMailIds":50,"latencyMs":{"p50":26.41,"p95":34.9,"p99":35.66,"max":35.66},"fdDelta":0,"rssDeltaMb":4.13,"backlog":50}
```

50 concurrent mixed calls (send + read + ack + heartbeat + claim). 0 unexpected errors; 3 claims were refused by the per-seat in-flight cap (designed backpressure, not failure). 50 unique mail ids, no duplicate delivery. p95 34.9 ms. File-descriptor delta 0 and RSS delta +4.13 MB after the burst, confirming bounded resource use.

## Notes

- Numbers above are live command output from this session; the snapshot tables are reproduced verbatim from `/tmp/plugin-ls-before.txt` and `/tmp/plugin-ls-after.txt`.
- The plugin process was never started, so no daemon-side behaviour is claimed beyond what the SDK typecheck and in-process tests prove.

## Fix cycle 2026-12-09T04:19:45Z: missing `test:load` script

Live gate found `npm run test:load` exiting 1 because the script was absent from `package.json`, although the load smoke test exists at `test/load-smoke.test.ts`.

Fix: added `"test:load": "vitest run test/load-smoke.test.ts --reporter=verbose"` to `package.json` scripts. No other change.

```
$ npm run test:load

> autonomous-workspace-swarm@0.1.0 test:load
> vitest run test/load-smoke.test.ts --reporter=verbose


 RUN  v4.1.12 /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm

stdout | test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls
LOAD_SMOKE {"calls":50,"errors":0,"errorSamples":[],"expectedBackpressure":3,"uniqueMailIds":50,"latencyMs":{"p50":35.3,"p95":47.83,"p99":49.01,"max":49.01},"fdDelta":0,"rssDeltaMb":4.69,"backlog":50}

 ✓ test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls 74ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  04:19:44
   Duration  1.27s (transform 1.04s, setup 0ms, import 1.10s, tests 77ms, environment 0ms)
EXIT CODE: 0
```

The smoke ran 50 concurrent mixed calls with `errors: 0`, 50 unique mail ids, 3 expected backpressure refusals from the per-seat in-flight cap, `fdDelta: 0` and `rssDeltaMb: 4.69`.

## Standing-instruction cycle 2026-12-09T04:41:21Z: hardening fixes and final gate run

Five gaps found by self-audit were fixed (only in this lane):
1. `TaskRegistry.stop` settled stuck tasks sequentially (N x grace + fallback); it now settles them in parallel, bounded by grace + fallback. Covered by a timing test.
2. `LeaseLock.acquire` timeout threw a generic `Error`; it now throws a structured, retryable `E_CONFLICT`.
3. The leader tick could never execute accepted spawn proposals because the spawner was only created by a separate lazy accessor (`if (!spawner) break`); the tick now builds it through the same factory. Accepted `policy` proposals are also executed idempotently through the opt-in `paseo schedule` CLI adapter, deduplicated by deterministic schedule name so a restart cannot create a second schedule.
4. Added `test/runtime.test.ts` (hooks, RPCs, subscription, tool injection and restart recovery through a fake plugin host), `test/scheduler.test.ts` (CLI adapter against a stub executable) and a parallel-stop timing test.
5. The Paseo Mail bridge derived envelope ids/nonces from raw external ids, which can be shorter than the protocol minimum; it now uses deterministic SHA-256-derived ids. Added `test/mail-bridge.test.ts` proving single ingest, no duplication, read-only behaviour, and that unseated recipients are skipped.

### Gate: typecheck

```
$ npm run typecheck

> autonomous-workspace-swarm@0.1.0 typecheck
> tsc --noEmit
EXIT CODE: 0
```

### Gate: test

```
$ npm test

> autonomous-workspace-swarm@0.1.0 test
> vitest run


 RUN  v4.1.12 /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm


 Test Files  14 passed (14)
      Tests  78 passed (78)
   Start at  04:40:59
   Duration  1.01s (transform 1.94s, setup 0ms, import 5.02s, tests 1.66s, environment 2ms)
EXIT CODE: 0
```

### Gate: test:load (50 concurrent mixed calls)

```
$ npm run test:load

> autonomous-workspace-swarm@0.1.0 test:load
> vitest run test/load-smoke.test.ts --reporter=verbose


 RUN  v4.1.12 /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm

stdout | test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls
LOAD_SMOKE {"calls":50,"errors":0,"errorSamples":[],"expectedBackpressure":3,"uniqueMailIds":50,"latencyMs":{"p50":33.46,"p95":44.18,"p99":45.05,"max":45.05},"fdDelta":0,"rssDeltaMb":4.69,"backlog":50}

 ✓ test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls 73ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Start at  04:41:00
   Duration  291ms (transform 91ms, setup 0ms, import 141ms, tests 75ms, environment 0ms)
EXIT CODE: 0
```

`paseo plugin ls` was checked again at 2026-12-09T04:39:09Z. The `autonomous-workspace-swarm` plugin does not appear in any snapshot (before, fix-cycle, after, final), so this lane never installed or enabled it.

The raw `diff` against the 2026-12-08T06:31:57Z baseline now exits 1 because three **unrelated** plugins changed during the 24 h window from concurrent activity outside this lane: `paseo-playbooks` disabled -> running, `quality-gate` disabled -> running, and `project-groups` was updated to a new revision/checkout. At 2026-12-09T04:19:24Z, immediately before this hardening cycle, the snapshot was still byte-identical to the baseline (`diff` exit 0), which shows the drift happened after and outside this lane's work. No install, enable, update or remove command was run here at any point.

---

## Amendment (2026-12-11T02:10Z) — R2 + R5 closure

**R2** — reviewers C-SantaB/C-SantaC failed R2 because `package.json` had no `lint`/`build` scripts. Added: `lint` = `tsc --noEmit --noUnusedLocals --noUnusedParameters`; `build` = `tsc -p tsconfig.build.json` (emits to `dist/`). Dead `reason` param renamed `_reason` to satisfy strict-unused.

**R5** — reviewer C-SantaB failed R5: spawner daemon calls (`createAgent`/`send`/`archive`/`getAgent`/`workspaceDirectory`/`listAgents`) and tick-driven `ensureSeat` had no timeout. Fixed: every `PaseoPort` call in `server/spawner.ts` is now wrapped in `withTimeout(..., CALL_TIMEOUT_MS = 30_000, undefined, label)`. No unwrapped daemon calls remain (grep-verified below).

### `grep paseo\\.(createAgent|send|getAgent|archive|workspaceDirectory|listAgents)` — all wrapped

```
$ grep -n "paseo\\.\\(createAgent\\|send\\|getAgent\\|archive\\|workspaceDirectory\\|listAgents\\)" server/spawner.ts
85:        const current = existing.agentId ? await withTimeout(this.options.paseo.getAgent(existing.agentId), CALL_TIMEOUT_MS, undefined, "getAgent") : null;
114:      const agents = await withTimeout(this.options.paseo.listAgents(), CALL_TIMEOUT_MS, undefined, "listAgents");
144:        (input.workspaceId ? await withTimeout(this.options.paseo.workspaceDirectory(input.workspaceId), CALL_TIMEOUT_MS, undefined, "workspaceDirectory") : null) ??
153:      const agent = await withTimeout(this.options.paseo.createAgent({
209:    await withTimeout(this.options.paseo.archive(seat.agentId), CALL_TIMEOUT_MS, undefined, "archive");
224:        this.options.paseo.send(
239:      const agent = await withTimeout(this.options.paseo.getAgent(input.agentId), CALL_TIMEOUT_MS, undefined, "getAgent").catch(() => null);
261:        const agent = await withTimeout(this.options.paseo.getAgent(seat.agentId), CALL_TIMEOUT_MS, undefined, "getAgent").catch(() => null);
```

### `npm run typecheck && npm run lint && npm run build && npm test` — verbatim

```

> autonomous-workspace-swarm@0.1.0 typecheck
> tsc --noEmit

typecheck exit: 0

> autonomous-workspace-swarm@0.1.0 lint
> tsc --noEmit --noUnusedLocals --noUnusedParameters

lint exit: 0

> autonomous-workspace-swarm@0.1.0 build
> tsc -p tsconfig.build.json

build exit: 0
> autonomous-workspace-swarm@0.1.0 test
> vitest run


 RUN  v4.1.12 /home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm


 Test Files  28 passed (28)
      Tests  156 passed (156)
   Start at  02:09:34
   Duration  971ms (transform 2.98s, setup 0ms, import 6.86s, tests 3.58s, environment 4ms)

test exit: 0
```

---

## Lane C re-verification (2026-12-12T03:39Z) — fresh builder, raw gates

Replacement Lane C builder re-ran all five gates once each in `/home/x/2BFD-AF42-command/plugins/autonomous-workspace-swarm`. Raw output and exit codes follow.

### Environment (live)

```
$ node --version        -> v25.7.0
$ npm --version         -> 11.10.1
$ paseo --version       -> 0.21.1        # DRIFT: earlier sections recorded 0.20.0
$ node -e "console.log(require('./node_modules/@getpaseo/plugin/package.json').version)"
0.20.0                                    # SDK still 0.20.0; paseo-plugin.json requires >=0.20.0 (satisfied)
$ paseo plugin ls | wc -l  -> 52          # DRIFT: baseline table had 41 rows (unrelated plugins added/removed by other lanes)
$ paseo plugin ls | grep -i autonomous-workspace-swarm  -> NOT PRESENT
```

The plugin is **not installed and not enabled**; no `paseo plugin install|enable|update|reload|remove` was run by this lane.

### Gate: typecheck

```
$ npm run typecheck
> autonomous-workspace-swarm@0.1.0 typecheck
> tsc --noEmit
TYPECHECK_EXIT=0
```

### Gate: lint

```
$ npm run lint
> autonomous-workspace-swarm@0.1.0 lint
> tsc --noEmit --noUnusedLocals --noUnusedParameters
LINT_EXIT=0
```

### Gate: build

```
$ npm run build
> autonomous-workspace-swarm@0.1.0 build
> tsc -p tsconfig.build.json
BUILD_EXIT=0
```

`dist/` is emitted (index.client.js, index.server.js, client/, server/, shared/, and test/). Build produces no diagnostics.

### Gate: test

```
$ npm test
> autonomous-workspace-swarm@0.1.0 test
> vitest run

 Test Files  28 passed (28)
      Tests  156 passed (156)
   Start at  03:39:46
   Duration  1.49s (transform 6.56s, setup 0ms, import 13.51s, tests 4.87s, environment 6ms)
TEST_EXIT=0
```

**Correction — the 28-file / 156-test count is a double-count, not 156 unique tests.** There are only 14 source test files (`ls test/ | wc -l` = 14). `tsconfig.json` has `"include": ["**/*.ts", "**/*.tsx"]` with `"exclude": ["node_modules"]`, so `npm run build` compiles `test/*.ts` into `dist/test/*.js`. There is **no vitest config** excluding `dist/`, so vitest executes every test twice (once from source, once from the compiled copy). Verified:

```
$ ls test/ | wc -l            -> 14
$ ls dist/test/               -> 14 *.test.js files (engine, leases, limits, load-smoke, mail-bridge,
                                 mailbox, rotation, runtime, scheduler, seats, spawner, stop, tasks, tools)
$ npx vitest run --exclude 'dist/**' --reporter=dot
 Test Files  14 passed (14)
      Tests  78 passed (78)
   Start at  03:40:12
```

So the **true unique coverage is 14 files / 78 tests**, all passing. In this same diagnostic run the same load-smoke test visibly executed twice (`dist/test/load-smoke.test.js` and `test/load-smoke.test.ts`), confirming the duplication.

### Gate: test:load (50 concurrent mixed calls)

```
$ npm run test:load
> autonomous-workspace-swarm@0.1.0 test:load
> vitest run test/load-smoke.test.ts --reporter=verbose

stdout | test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls
LOAD_SMOKE {"calls":50,"errors":0,"errorSamples":[],"expectedBackpressure":3,"uniqueMailIds":50,"latencyMs":{"p50":52.95,"p95":70.71,"p99":72.12,"max":72.12},"fdDelta":0,"rssDeltaMb":4.13,"backlog":50}

 ✓ test/load-smoke.test.ts > load smoke (50 concurrent calls) > stays bounded and correct under 50 concurrent mixed calls 112ms

 Test Files  1 passed (1)
      Tests  1 passed (1)
   Duration  420ms
TESTLOAD_EXIT=0
```

50 concurrent mixed calls, `errors: 0`, 50 unique mail ids, 3 expected backpressure refusals, `fdDelta: 0`, `rssDeltaMb: 4.13`.

### EVIDENCE.md vs. real files — verification

- `package.json` scripts `typecheck`, `lint`, `build`, `test`, `test:load` — all present and identical to what the gates invoke. ✓
- README-referenced source files exist: `server/leases.ts`, `files.ts`, `stop.ts`, `mailbox.ts`, `seats.ts`, `spawner.ts`, `journal.ts`, `redact.ts` all present under `server/`. ✓
- `dist/` build output exists after `npm run build`. ✓
- Plugin not installed/enabled — confirmed above. ✓
- Test count: earlier "156 tests / 28 files" claims are **inflated by the dist double-run**; true unique total is **78 tests / 14 files**. Corrected here.

### Residual gaps (explicit)

1. **Test double-count (open).** `npm test` after a `build` reports 28 files / 156 tests because `tsconfig.build.json` emits `dist/test/*.js` and vitest has no `exclude: ['dist/**']`. On a clean tree (no `dist`) it reports 14 / 78. This makes test counts environment-dependent and re-runs tests against possibly stale compiled output. Not fixed in this relay-only lane.
2. **Environment drift (informational).** `paseo --version` is now 0.21.1 (EVIDENCE originally recorded 0.20.0, matching the `@getpaseo/plugin` SDK at 0.20.0). `paseo-plugin.json` requires `>=0.20.0`, so 0.21.1 satisfies it, but no run against a 0.21.x daemon is claimed.
3. **`paseo plugin ls` drift (informational).** 52 rows now vs 41 in the baseline table; unrelated to this lane. No plugin install/enable occurred here.
4. **No daemon-side behaviour claimed.** The plugin process was never started; only typecheck, compile, and in-process vitest evidence exist.
5. **Install/enable not performed** (correct by instruction; requires separate human GO).


### Round-2 fix pass (2026-12-12) — test double-count fixed

Residual gap 1 above (28 files / 156 tests after a build) is now fixed:

1. New `vitest.config.ts` excludes `**/dist/**` (and node_modules), so
   vitest only ever runs source tests in `test/`.
2. `tsconfig.build.json` excludes `test/`, `dist/`, and
   `vitest.config.ts`, so `npm run build` no longer emits compiled test
   copies into `dist/` at all.

Verified live after this pass (`rm -rf dist` first, then build, then test):

```
$ npm run typecheck   # exit 0
$ npm run lint        # exit 0
$ npm run build       # exit 0 — dist/ contains client, server, shared, index.*.js (no test/)
$ npm test            # exit 0 — Test Files 14 passed (14), Tests 78 passed (78)
$ npm run test:load   # exit 0 — 50-concurrent smoke, errors 0, uniqueMailIds 50, fdDelta 0
```

Residual gaps 2–5 above are unchanged.

### Round-2 completion pass (2026-12-12) — files trim

`package.json` `files` trimmed of nonexistent entries (`index.client.ts`,
`index.server.tsx` do not exist in this lane). No other changes this pass;
gates re-verified green (see round-2 fix pass above for counts).
