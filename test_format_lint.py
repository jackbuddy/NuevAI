"""format_lint.format_lint(q, a): the answer-style linter. One test per rule plus the boundaries (word counts, bullet counts). Pure; no I/O.
Run: python test_format_lint.py"""
from format_lint import format_lint, words
from testkit import Checker

T = Checker("format_lint")
check = T.check
words_n = lambda n: " ".join(["word"] * n)
BUL = lambda n: "\n".join(f"- item {i}" for i in range(n))

check("clean answer has no violations", format_lint("when is lunch", "Lunch is at 12:10 PM.") == [])
check("empty / whitespace answers are not linted", format_lint("q", "") == [] and format_lint("q", "  \n ") == [])
check("words() counts runs of non-space", words("a  b\tc\nd") == 4 and words("") == 0)

# too_long: strictly more than 180 words and neither a table nor 4+ bullets
check("too_long: 180 words is fine", "too_long" not in format_lint("q", words_n(180)))
check("too_long: 181 words flags", "too_long" in format_lint("q", words_n(181)))
check("too_long: a table excuses length", "too_long" not in format_lint("q", words_n(181) + "\n| a | b |"))
check("too_long: 4 bullets excuse length, 3 do not", "too_long" not in format_lint("q", words_n(181) + "\n" + BUL(4)) and "too_long" in format_lint("q", words_n(181) + "\n" + BUL(3)))

# heading_in_short: a heading in under 120 words
check("heading_in_short: flags a short answer with a heading", "heading_in_short" in format_lint("q", "## Title\n" + words_n(50)))
check("heading_in_short: 120 words is allowed", "heading_in_short" not in format_lint("q", "## Title\n" + words_n(119)))

# bare_url vs markdown link
check("bare_url: a naked URL flags", "bare_url" in format_lint("q", "See https://nueva.org/x for details."))
check("bare_url: a markdown link does not", "bare_url" not in format_lint("q", "See [the page](https://nueva.org/x) for details."))
check("bare_url: a naked URL next to a markdown link still flags", "bare_url" in format_lint("q", "[a](https://a.org) and https://b.org"))

# missing_link only for how/where + an action word, unless the answer admits it has no link
check("missing_link: 'how do I book a tour' with no link flags", "missing_link" in format_lint("How do I book a tour?", "Call the front desk."))
check("missing_link: a link satisfies it", "missing_link" not in format_lint("How do I book a tour?", "Use [this page](https://nueva.org/tour)."))
check("missing_link: an honest 'I don't have' is allowed", "missing_link" not in format_lint("How do I register?", "I don't have a registration link."))
check("missing_link: not triggered by questions without an action word", "missing_link" not in format_lint("How is the weather", "Sunny."))

# source_leak
for leak in ("According to the context, it is 5.", "See chunk_id 12.", "Source: handbook.pdf", "see [1] above", "document 3 says"):
    check(f"source_leak: {leak!r}", "source_leak" in format_lint("q", leak))
check("source_leak: ordinary prose is clean", "source_leak" not in format_lint("q", "Lunch is at noon in the cafe."))

# unclosed_markdown
check("unclosed_markdown: odd ** count", "unclosed_markdown" in format_lint("q", "This is **bold"))
check("unclosed_markdown: odd ``` count", "unclosed_markdown" in format_lint("q", "```code"))
check("unclosed_markdown: a half-written link", "unclosed_markdown" in format_lint("q", "see [here](https://nu"))
check("unclosed_markdown: balanced markup is fine", "unclosed_markdown" not in format_lint("q", "**bold** and `x` and [a](https://a.org)"))

# bullets_under_3: exactly 1, or 2 in a short answer
check("bullets_under_3: one bullet flags", "bullets_under_3" in format_lint("q", "Intro.\n- only"))
check("bullets_under_3: two bullets in a short answer flag", "bullets_under_3" in format_lint("q", "- a\n- b"))
check("bullets_under_3: two bullets in a longer answer are fine", "bullets_under_3" not in format_lint("q", words_n(45) + "\n- a\n- b"))
check("bullets_under_3: three bullets are fine", "bullets_under_3" not in format_lint("q", BUL(3)))

# filler / emoji / overbold
for opener in ("Sure, here you go.", "Certainly! It is noon.", "Great question - noon.", "As an AI, I think noon."):
    check(f"filler_opener: {opener!r}", "filler_opener" in format_lint("q", opener))
check("filler_opener: only at the start", "filler_opener" not in format_lint("q", "Lunch is at noon. Sure."))
check("emoji flags", "emoji" in format_lint("q", "Lunch is at noon \U0001F600"))
check("overbold: 5 bold spans flag, 4 do not", "overbold" in format_lint("q", " ".join(f"**b{i}**" for i in range(5))) and "overbold" not in format_lint("q", " ".join(f"**b{i}**" for i in range(4))))

# purity
a = "Sure! **x https://a.org"
check("format_lint is deterministic and does not depend on call order", format_lint("q", a) == format_lint("q", a) == sorted(format_lint("q", a), key=format_lint("q", a).index))
T.done()
