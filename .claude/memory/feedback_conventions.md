---
name: feedback-conventions
description: "Writing and coding conventions for anything shipped: French UI, English code, no em dash, gender-neutral French, generic events, fictional test data."
metadata:
  type: feedback
---

- **French is the product language**: every string a volunteer, a pole leader or the régie can
  read. Code, identifiers, comments and notes stay in English.
- **No em dash (U+2014) in anything a user can see.** Rephrase the sentence; do not swap it for
  a hyphen.
- **Gender-neutral French** when a sentence names a person: avoid gendered pronouns and
  participle agreement (« Personne placée » → « Placement fait », or the median point when
  unavoidable: « partant·e »).
- **Generic events**: an event's figure is a setting with that figure as default, never a
  constant. A new setting gets a sensible default for a new event and keeps older events as
  they were (often: on for events made before, off for a new one).
- **Test data is fictional**: `@example.org`, `06 00 00 00 00`, invented names, invented places
  and amounts. Never a real person, form, organisation figure or address, not even in a
  screenshot.

**Why:** the users are volunteers who are not technical, half of them are women, and the
repository is public.
