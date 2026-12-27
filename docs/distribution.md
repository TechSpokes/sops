# Offline conformance distribution 1.0.0

Use Node 24. From a reviewed, clean checkout record the commit and build
twice into fresh directories. Compare the printed SHA-256 manifest digests.
Test with the locked development dependencies before release.
The builder reads the frozen sources in `releases/1.1.0`, which include
all members of this version.

```sh
node tools/distribution.mjs build ../bundle
node tools/distribution.mjs build ../second
node tools/distribution.mjs verify ../bundle TRUSTED_DIGEST
```

Replace TRUSTED_DIGEST with the digest obtained independently from the
release owner. Use a trusted copy of distribution.mjs from the same
release for verification. A digest in the downloaded directory alone
cannot establish trust. Verify in an isolated, read-only staging directory
before executing any bundled code. Reject missing, extra or changed files.
Archive the exact LF-normalized bytes with the manifest, version and commit.
Publish the archive and authenticated digest separately. Never replace
a released version. Change the version and verifier for a new file set.

After verification change to the extracted bundle root. No installation,
provider access, credentials or repository checkout are required.

```sh
node --permission --allow-fs-read=. tools/consume.mjs
```

The consumer checks the supplied synthetic plans against recorded calls
and terminal outcomes twice, including ordered collection assembly,
duplicate rejection, uncertain writes, blocked retry and fencing. Proposed
effects are compared as data only. It implements the fixture subset.
Compilers should independently reproduce the plan and source map from
each YAML and JSON pair. Test other transition and profile cases directly
against the corresponding versioned vectors. Only format 1.0.0 is supported.
