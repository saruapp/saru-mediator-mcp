# CLAUDE.md

Bu repo `arabuluculuk-monorepo` içinde alt modüldür. Kurallar monorepo kökündeki `AGENTS.md`
(`../../AGENTS.md`) ve ilgili `AGENTS-*.md` dosyalarındadır; burada tekrar edilmez.

## Commit kuralları (kesin)

- Claude ya da başka bir yapay zekâ asistanı kendiliğinden commit, tag, push, rebase veya
  filter-branch yapmaz. Bunları geliştirici yapar.
- Commit mesajına ve PR açıklamasına `Co-Authored-By: Claude …` ya da başka bir yapay zekâ
  için `Co-Authored-By` satırı, `Claude-Session:` satırı veya "Generated with Claude Code" yazılmaz.
- Commit yazarı ve committer hiçbir zaman Claude olmaz.
