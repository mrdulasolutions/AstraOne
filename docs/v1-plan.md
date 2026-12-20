# AstraOne v1 engineering plan

Starting point is v0.6.0 (bac87c7). The goal is reliable control of a Mac by voice with model choice intact. These are integration milestones on one branch. Each step includes tests, review and another pass on failures.

| Milestone | User outcome | Acceptance checks |
| --- | --- | --- |
| 0.7 · Picking a control | Target a button by label, section and application. Ambiguous or inaccessible targets stop safely. | Duplicate names, disabled and clipped controls, late results, changes during animation, wrong display, cancellation and delayed verification. |
| 0.8 · Reading the live display | Ask about hard-to-read text on one or both monitors. Use a detailed region of the existing stream. | Synthetic native OCR, fractional coordinates, Retina and ultrawide layouts, negative origins, gaps, picker refusal, stale owners, no new capture. |
| 0.9 · Application workflows | Use role and section context in browsers and deterministic Mac actions for supported workflows. | Browser page versus toolbar, large trees, tab identity, editing and Finder fixtures, interrupt between steps, no duplicate writes. |
| 0.10 · Speech | Prepare during speech, respond promptly to complete commands and respect corrections. | No partial execution, pre-roll, wake and follow-up behavior, dictation pauses, barge-in, emergency stop. |
| 1.0 · Integration | The same targeting and verification contract applies in local commands, chat and Live. | Full unit suite, native build, isolated Electron tests, benchmark results with denominators, packaging checks, privacy and recovery documentation. |

## Release review

- Treat unresolved identity, changed scope, cancelled work and incomplete searches as reasons to withhold input. A later frame alone cannot verify an action.
- Exercise both simulated and available physical layouts. Report synthetic and hardware results separately. Never report a percentage from a different population as a field reliability guarantee.
- Record which app and processor combinations were tested. Keep secrets, private screen contents and documents out of fixtures. Networked model tests and publication are separate from deterministic checks.
- Compare labeled and small targets, ambiguous cases, display leakage, false success, interruption and latency with the research goals. Report gaps before promotion.
- Evaluate optional icon detection, browser integration and decision services against local baselines. Keep model selection independent and avoid permanent background screen or microphone collection.

## Stable · 1.0.0

[Download v1.0.0](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0) or see [compatibility guidance](wiki/FAQ.md#why-does-macos-say-an-update-is-required).

| Check | Scope and results |
| --- | --- |
| CPU compatibility | All 20 Mach-O files in each bundle include the target architecture. Each ZIP matches its mounted DMG app. Intel validation on the development Mac used static checks only. |
| Updates | Tested selection of Apple silicon downloads for translated Intel processes and rejection of Intel-only fallback assets. The installed Intel copy can be replaced manually at the same version. |
| Source checks | [CI](https://github.com/mrdulasolutions/AstraOne/actions/runs/50577845509) ran the native module checks and source suite on Apple silicon and Intel macOS runners. The local suite passed 312 tests with synthetic speech enabled on rerun. A cold Apple Vision request timed out on the first run. |
| Packaged code | 92 source files matched the release commit on both CPUs. 88 offline tests passed against code extracted from the Apple silicon build. |
| Target ranking | All 576 simulated cases ranked the expected target first. The test measures ranking on generated layouts. |

These checks do not establish full macOS 28 compatibility. Real-world voice commands, permission prompts and desktop actions on a physical Intel Mac still need separate evaluation.

## Public prerelease · 1.0.0-rc.5

The [RC5 prerelease](https://github.com/mrdulasolutions/AstraOne/releases/tag/v1.0.0-rc.5) matches the [screenshot tour](screenshots.md). The stable release at the time was v0.6.0. Both apps and DMGs are signed and notarized.

| Check | Scope and results |
| --- | --- |
| Distribution | Gatekeeper accepted both DMGs and apps. The ZIP and mounted DMG contents matched for each CPU. The packaged native modules loaded on Apple silicon and under Rosetta for x64. Intel hardware testing remains open. |
| Automated suite | 310 tests passed on the development Mac with the optional synthetic speech fixture enabled. |
| Target ranking | All 576 generated scenarios ranked the intended control first. These are synthetic labels and coordinates. |
| Native cursor | A fixture on the 1728 × 1117 Retina and 3440 × 1440 external display received the expected clicks, double-click, context menu and scroll. Concurrent pointer movement affected early runs. The idle repeat passed on both displays with the system pointer unchanged. |
| Offline practice | Eight scenarios with two requests apiece passed using a hidden Chromium test page. No provider calls. This does not measure other apps or native Mac Accessibility. |
| Session switching | An initial Vision read timed out. The rerun read the same generated label on one display and in the combined stream, then stopped capture on disconnect. |

The packaged desktop tour test was stopped during the run to avoid focus changes on a working Mac. The source desktop test passed. Offline checks against the packaged code covered 76 tests and verified 89 app files against source. Live provider reliability and Intel qualification remain open.

## Earlier trial · 1.0.0-rc.1

RC1 through RC4 were local trials. RC5 is the first public v1 candidate.

| Check | Evidence on the development Mac |
| --- | --- |
| Automated checks | 258 passed, no skips, including native AX fixtures, generated speech, synthetic Vision text, interruption and display changes. |
| Browser actions | 144 passing checks on controlled pages in Aside and Chrome. Each browser ran 19 checks per monitor in single-display mode and 17 per monitor with both displays selected. Controls included nested and duplicate labels, a delayed change, adjacent targets, formatting, fields, links and tab identity. |
| Physical input | The built-in 1728 × 1117 display at 2× and the Z34 at 3440 × 1440 at 1× received the expected edge clicks, double-click, context menu and scroll in a test window. Finder opened a temporary folder and selected its file. |
| Generated targets | On 576 labeled cases, the first 48 entries included the intended control 300 times. Ranking by label and section placed it first 576 times. No incorrect points or targets on an unshared monitor were observed in these fixtures. |
| Speech | Six generated short utterances reached a decision boundary 256–320 ms earlier than the baseline. A paused dictation stayed intact. These timings exclude inference, networking and execution. |
| Session lifecycle | Electron tested onboarding, approvals, cursor drawing, startup, live sharing, switching displays, OCR, disconnect and stop using synthetic streams and simulated provider connections. |

A Chrome fixture initially timed out opening a window. The individual runs passed. A cursor check detected mouse movement on one run and passed on both displays when repeated. A static-stream OCR timeout exposed a resolution change during decoding. The renderer now reads the current track after checking its dimensions and flags when a newer frame cannot be confirmed.

## Ongoing validation

1. Try the candidate with everyday speech, background noise and corrections. Check that cancelling a task stops further input. Verify the user's preferred provider on public content with explicit permission for live traffic.
2. Review misses on changing web pages, modal dialogs and real editor documents in Pages and Word. Log only the command category, expected outcome and failure class. Treat any wrong-display action, duplicate write or false confirmation as a blocker.
3. Test fresh permission grants and an upgrade on another Mac. Test desktop control and voice on a physical Intel Mac. Verify stable update discovery, signing and notarization for each shipping artifact.
4. Compare remaining unlabeled-control failures with a browser-specific integration or local icon model only if they justify new permissions, model size or latency. The candidate uses macOS Accessibility and Apple Vision. It adds no browser extension or external decision service.

For a missed action, stop with **⌘ Esc**, check the selected display and app, and review the current state before trying again. To leave a prerelease, quit AstraOne and reinstall the [stable build](https://github.com/mrdulasolutions/AstraOne/releases/latest). Keep the same Applications location.
