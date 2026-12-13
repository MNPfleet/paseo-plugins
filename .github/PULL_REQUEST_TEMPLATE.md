## Lane(s) touched

<!-- One plugin per PR where possible. Prefix title with [plugin-id]. -->

## Gates run (paste results)

- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm run build`
- [ ] `npm test`
- [ ] `npm run test:load` (50-concurrent smoke, where the plugin has one)

## Safety attestation

- [ ] No secrets, tokens, `.env`, or credential files in the diff
- [ ] No `node_modules/`, `dist/`, logs, or files >10 MB
- [ ] Lane safety invariants preserved (see AGENTS.md)
- [ ] No `paseo plugin install/enable` performed — install needs a separate human GO

## Summary

<!-- What changed and why. Note any gate known NOT to pass and why. -->
