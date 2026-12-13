# Security policy

## Supported versions

Only the [latest release](https://github.com/KingAdonay/AgentDeck/releases/latest) receives security fixes. Please update before reporting.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**. Include the version, your OS, steps to reproduce, and what an attacker could achieve.

You'll get an acknowledgement within a week. Once a fix is released, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Scope

AgentDeck only reads local files: the transcripts Claude Code and Codex CLI write, plus `git` output for your project folders. It makes no network requests. The issues that matter most are:

- anything that lets transcript content (text an agent or a web page put there) run code, load remote content, or escape the sandboxed renderer;
- bypasses of the Electron security baseline (context isolation, sandbox, navigation and permission lockdown, CSP);
- task history storing more than its documented metadata (see [ARCHITECTURE.md](docs/ARCHITECTURE.md#task-history));
- tampering with release artifacts or the release pipeline.
