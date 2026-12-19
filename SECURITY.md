# Security policy

## Report a vulnerability privately

Email [matt@mrdula.solutions](mailto:matt@mrdula.solutions?subject=AstraOne%20security%20report) with the subject **AstraOne security report**. Keep suspected vulnerabilities out of public issues, discussions and pull requests until a fix is coordinated.

Include the commit or app version, macOS version, relevant provider type, approval mode and the smallest reproducible example using dummy data. Describe what access was expected and what occurred. Remove tokens, private prompts, screenshots of real accounts, personal paths and raw logs.

## Scope

Development is on `main`. Reports about older builds are welcome. Identify the exact build so maintainers can compare behavior. Review especially sensitive paths such as desktop actions after Stop, permission changes, capture scope, tool registration, credential storage and the loopback MCP server.

## If something unexpected happens

1. Press **⌘ Esc**. Check the destination app for actions already taken.
2. Stop the inbound MCP server and disconnect affected tools. Rotate exposed provider keys and server tokens at their source.
3. Recheck macOS privacy grants and the selected display before resuming. See [Privacy](PRIVACY.md) for what can be retained or sent.
