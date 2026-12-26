# Portable decisions

First experiment for [issue 9](https://github.com/TechSpokes/sops/issues/9).
Run from the repository root with Node 24 and Rust/Cargo. On a new machine,
populate Cargo's cache once with `cargo fetch --locked --manifest-path conformance/Cargo.toml`.
Both runners then consume the same UTF-8 JSON on stdin offline without credentials.

```sh
node conformance/branch.mts < conformance/branch.json
cargo run --manifest-path conformance/Cargo.toml --locked --offline < conformance/branch.json
```

In PowerShell, omit the input redirection and prefix each command with
`Get-Content -Raw conformance/branch.json |`.

The 1.0.0 branch fixture starts at decide. A boolean selects the plan's
yes or no destination. Any other approval value preserves state and yields
EXPECTED_BOOLEAN. No effects are emitted. Compare the entire result by
JSON value, ignoring object key order and preserving array order and types.
Absent fields differ from explicit null. Numeric and time fields are outside
this first profile. Inputs are trusted fixtures, not arbitrary workflow plans.

Both runners must reproduce the approved result on a negative control that
deliberately expects the wrong destination. Any unexpected mismatch fails
the process. The negative control is separate from the passing cases.

Next cover numeric and time rules, retry and restart, cancellation and
permutations of parallel completions. No production runtime is selected.
