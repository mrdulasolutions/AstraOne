# Contributing to AstraOne

Bug reports, documentation fixes and pull requests are welcome. Please follow the [community code of conduct](CODE_OF_CONDUCT.md). For a new capability that changes permissions, data sharing or the tool protocol, open an issue describing the user workflow first. Report vulnerabilities [privately](SECURITY.md).

## Report a problem

[Choose an issue form](https://github.com/mrdulasolutions/AstraOne/issues/new/choose) for desktop control, voice, permissions and sharing, model or agent connections, or a general bug. Include your build, the command you tried with sample data and the result you saw. For a feature request, describe the task and what you would say to Astra. Use the documentation form for an outdated example or missing setup step.

## Set up a checkout

Use a Mac with Xcode Command Line Tools and Node.js 24. Fork the repository and create a topic branch from `main`.

```sh
npm ci
npm run check
npm start
```

The [developer guide](DEVELOPER.md) maps the main process, renderer, native module and tests. You can run the unit suite without credentials, model downloads or macOS privacy grants.

## Submit a change

1. Describe the behavior before and after. Add a regression test for a bug or document how you exercised a UI change.
2. Keep system calls in the main process and expose narrow preload methods. Validate tool arguments, check cancellation immediately before input and preserve approval boundaries.
3. Use synthetic content in tests and screenshots. Exclude credentials, screen contents, recordings, signing material, local profiles and packaged apps.
4. Run `npm run check`. For desktop changes, run `npm run test:desktop` and `npm run test:pointer`. Tell reviewers which Mac, OS, input modes and display layouts you tested.
5. Update the relevant guide and the **Unreleased** section of [CHANGELOG.md](CHANGELOG.md) for user-visible changes. Keep version bumps and publishing separate.

## Licensing and credit

Submit only work you created or have permission to contribute. Unless explicitly stated otherwise, contributions intentionally submitted for inclusion are under the [Apache License, Version 2.0](LICENSE), including Section 5.

For dependencies, assets and models, document the origin, version and terms in [NOTICE.md](NOTICE.md). Preserve upstream notices. The direct dependency check flags GPL-family identifiers. Review transitive dependencies and bundled assets separately.
