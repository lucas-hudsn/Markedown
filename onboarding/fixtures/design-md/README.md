# DESIGN.md import fixtures

Third-party DESIGN.md files for our two candidate demo brands, used to test the DESIGN.md importer.
They are reconstructions by the `oh-my-design` project, **not official brand files**, so the importer
should treat every value as declared evidence that a person still confirms.

| Brand | File | Bytes | Lint warnings | Source |
|---|---|---|---|---|
| deutschebahn | [deutschebahn/DESIGN.md](deutschebahn/DESIGN.md) | 8321 | 31 | [oh-my-design @ 973cabc](https://github.com/kwakseongjae/oh-my-design/blob/973cabc4fd27eed895d7e514d24d29abd2eeb535/design-md/deutschebahn/DESIGN.md) |
| zalando | [zalando/DESIGN.md](zalando/DESIGN.md) | 12516 | 31 | [oh-my-design @ 973cabc](https://github.com/kwakseongjae/oh-my-design/blob/973cabc4fd27eed895d7e514d24d29abd2eeb535/design-md/zalando/DESIGN.md) |

- `linter_diagnostics.json` next to each file holds the findings of the official `@google/design.md` 0.4.0 linter
  (zero errors, warnings only), as recorded in the DesignSpecs dataset. Use them as expected output when testing.
- Files are byte-identical to the source; SHA-256 below was verified on extraction.
- Source repo: `kwakseongjae/oh-my-design`, MIT License. Extracted via the DesignSpecs dataset
  (arXiv 2611.17713), which is itself marked for academic use only.

    a9466b9ffb19e1d497b8f5a52c8951fd7b42938cba6c5e174a99064e4149b624  deutschebahn/DESIGN.md
    9b2a7d4274bd7c84083f7201199059112daa06fcde419cf30511df65932e186e  zalando/DESIGN.md
